import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../src/index.js';
import { persistentRequest, policyFor } from '../src/request.js';
import { catalog } from './catalog.mjs';

const model = { provider: 'openai-codex', id: 'gpt-6.3-astra', compat: { supportsMidConvoEffort: true } };
const payload = { model: model.id, input: [{ role: 'user', content: 'task' }], reasoning: { effort: 'medium', summary: 'auto' } };
const clock = 'clock__curr_time';
function setup(t, blocked = false) {
  const events = {}, state = { active: ['bash'], aborts: 0 };
  const ctx = {
    model, isIdle: () => true, hasPendingMessages: () => !!state.pending, abort: () => state.aborts++,
    ui: { setStatus: (_, s) => state.status = s, notify: m => state.notice = m },
  };
  register({
    registerTool: tool => state.tool = tool,
    registerCommand: (_, cmd) => state.command = args => cmd.handler(args, ctx),
    getActiveTools: () => state.active,
    getAllTools: () => blocked ? [] : [{ name: clock }],
    setActiveTools: tools => { if (!blocked) state.active = tools; },
    on: (name, fn) => events[name] = fn,
  }, () => catalog);
  state.emit = (key, data = {}) => {
    if (key === 'before_agent_start') {
      state.options = { sections: {} };
      data = { messageType: 'user', systemPromptOptions: state.options, ...data };
    }
    return events[key]?.(data, ctx);
  };
  state.request = (body = payload) => state.emit('before_provider_request', { payload: body });
  state.ctx = ctx;
  t.after(() => state.emit('session_shutdown'));
  return state;
}

test('only arms for idle Astra subscription sessions with a usable clock', async t => {
  for (const override of [{ model: { ...model, provider: 'openai' } }, { model: { ...model, id: 'other' } }, { isIdle: () => false }, {}]) {
    const s = setup(t, !Object.keys(override).length);
    Object.assign(s.ctx, override);
    await s.command('on');
    s.emit('before_agent_start');
    assert.equal(s.request(), undefined);
    assert.deepEqual(s.active, ['bash']);
    assert.ok(s.notice);
  }
});

test('one run, fixed deadline through compacted history, restores tools after settlement', async t => {
  const s = setup(t);
  await s.command('');
  assert.equal(s.request(), undefined);
  s.emit('before_agent_start');
  const first = s.request();
  assert.equal(first.reasoning.effort, 'disabled');
  assert.equal(first.reasoning.summary, 'auto');
  assert.equal(payload.reasoning.effort, 'medium');
  assert.equal(payload.input.length, 1);
  const { deadline } = (await s.tool.execute()).details;
  s.emit('session_compact');
  const next = s.request({ ...payload, input: [{ type: 'compaction' }] });
  assert.equal(next.reasoning.effort, 'disabled');
  assert.equal((await s.tool.execute()).details.deadline, deadline);
  await s.command('status');
  assert.match(s.notice, /elapsed/);
  s.active.push('extra');
  s.emit('agent_settled');
  assert.deepEqual(s.active, ['bash', 'extra']);
  assert.equal(s.request(), undefined);
  assert.equal(s.status, undefined);
  await assert.rejects(s.tool.execute());
});

test('historical updates cannot override persistent effort', () => {
  const change = { type: 'configuration_update', reasoning: { effort: 'high' } };
  const req = persistentRequest({ ...payload, input: [change, ...payload.input] }, 'high');
  assert.equal(req.reasoning.effort, 'medium');
  assert.deepEqual(req.input.filter(i => i.type === change.type).map(i => i.reasoning.effort), ['high', 'disabled']);
});

test('deadline aborts, never restarts itself', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const s = setup(t);
  await s.command('on');
  s.emit('before_agent_start');
  t.mock.timers.tick(86400000);
  assert.equal(s.aborts, 1);
  assert.equal(s.request(), undefined);
  assert.deepEqual(s.active, ['bash']);
});

test('off cancels active work; shutdown, tree, model change and abort clear state', async t => {
  for (const event of ['off', 'session_shutdown', 'session_tree', 'model_select', 'agent_settled']) {
    const s = setup(t);
    await s.command('on');
    s.emit('before_agent_start');
    assert.ok(s.active.includes(clock));
    if (event === 'off') await s.command('off');
    else s.emit(event, { aborted: true, model: { id: 'other' } });
    assert.equal(s.aborts, Number(event === 'off'));
    assert.equal(s.status, undefined);
    assert.equal(s.request(), undefined);
  }
});

test('catalog gates capability and caps advertised budgets', () => {
  const c = structuredClone(catalog);
  const m = c.models[0];
  m.model_messages.persistent_turn_budget.budget_seconds *= 2;
  assert.equal(policyFor(model, c).duration, 86400000);
  m.supported_reasoning_levels = [];
  assert.equal(policyFor(model, c), undefined);
  assert.equal(policyFor(model, {}), undefined);
});

test('refresh adds one durable reminder only after a complete tool batch', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const s = setup(t);
  await s.command('on');
  s.emit('before_agent_start');
  const { deadline } = (await s.tool.execute()).details;
  assert.ok(s.options.sections.persistent_mode.includes(deadline));
  const event = { toolResults: [{}], entries: [{ type: 'custom' }] };
  assert.equal(s.emit('turn_end', event), undefined);
  t.mock.timers.tick(43200000);
  const { entries } = s.emit('turn_end', event);
  assert.equal(entries.length, 2);
  assert.ok(entries[1].content.includes(deadline));
  assert.equal(s.emit('turn_end', event), undefined);
});

test('restored clock cleanup is deferred until run preparation', t => {
  const s = setup(t);
  s.active.push(clock);
  s.emit('session_start');
  s.emit('session_tree');
  assert.ok(s.active.includes(clock));
  s.emit('before_agent_start');
  assert.deepEqual(s.active, ['bash']);
});

for (const stopReason of ['error', 'toolUse', 'length']) {
  test('follow-up delivery retires mode after ' + stopReason, async t => {
    const s = setup(t);
    await s.command('on');
    s.emit('before_agent_start');
    s.emit('message_start', { message: { role: 'user', content: 'first' } });
    s.emit('input', { text: 'second', streamingBehavior: 'followUp' });
    s.emit('turn_end', { message: { stopReason }, toolResults: stopReason === 'toolUse' ? [{}] : [] });
    assert.ok(s.request());
    s.emit('message_start', { message: { role: 'user', content: 'second' } });
    assert.equal(s.request(), undefined);
  });
}

test('preparation failure does not reuse an old deadline on the next run', async t => {
  const s = setup(t);
  await s.command('on');
  s.emit('before_agent_start');
  s.emit('before_agent_start');
  assert.equal(s.request(), undefined);
  assert.ok(!s.active.includes(clock));
});

test('switching model does not rewrite the issued effort on a late answer', async t => {
  const s = setup(t);
  await s.command('on');
  s.emit('before_agent_start');
  s.request();
  s.emit('model_select', { model: { id: 'other' } });
  const message = { role: 'assistant', model: model.id, provider: model.provider, stopReason: 'stop' };
  assert.equal(s.emit('message_end', { message }).message.providerThinkingLevel, 'disabled');
  assert.equal(s.emit('message_end', { message }), undefined);
});

for (const [raw, delivered, images] of [
  ['/skill:foo', '<skill>expanded</skill>', []],
  ['check', 'check\n\nImage resized', [{}]],
]) {
  test('steering during preparation survives expansion: ' + raw, async t => {
    const s = setup(t);
    await s.command('on');
    s.emit('input', { streamingBehavior: 'steer', text: raw, images });
    s.emit('before_agent_start');
    for (const content of ['task', delivered]) s.emit('message_start', { message: { role: 'user', content } });
    assert.equal(s.request().reasoning.effort, 'disabled');
  });
}

test('only an approved visible TUI launch may take the armed task', async t => {
  const s = setup(t);
  await s.command('on');
  let confirms = 0;
  Object.assign(s.ctx, { hasUI: true, mode: 'tui' });
  s.ctx.ui.select = async (title, choices, options) => {
    assert.match(title, /^Request: worker-result/);
    assert.doesNotMatch(title, /[\r\n\x1b]|private/);
    assert.match(choices[0], /normally and keep armed/);
    assert.equal(options.timeout, 10000);
    return [choices[0], undefined, choices[1]][confirms++];
  };
  const launch = display => s.emit('before_agent_start', { messageType: 'custom', message: { display, customType: 'worker-result\n\x1b', content: 'private' } });
  await launch(false);
  await launch(true);
  assert.equal(s.request(), undefined);
  await launch(true);
  assert.equal(s.request(), undefined);
  await launch(true);
  assert.equal(confirms, 3);
  assert.equal(s.request().reasoning.effort, 'disabled');
  s.emit('message_start', { message: { role: 'user', content: 'unrelated' } });
  assert.equal(s.request(), undefined);
});

test('legacy persistent history is translated only on replay for the same Codex model', t => {
  const s = setup(t);
  const old = { role: 'assistant', provider: model.provider, model: model.id, providerThinkingLevel: 'persistent' };
  const other = { ...old, model: 'another' };
  const replay = s.emit('context_with_system', { messages: [old, other] });
  assert.deepEqual(replay.messages, [{ ...old, providerThinkingLevel: 'disabled' }, other]);
  assert.equal(old.providerThinkingLevel, 'persistent');
  assert.equal(s.emit('context_with_system', replay), undefined);
  assert.equal(s.request(), undefined);
});

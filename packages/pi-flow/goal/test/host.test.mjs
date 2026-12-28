import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = mkdtempSync(join(tmpdir(), 'goal-test-'));
const agentDir = join(cwd, 'agent');
mkdirSync(agentDir);
after(() => rmSync(cwd, { recursive: true, force: true }));
process.env.HOME = cwd;
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = '1';
const sdk = await import('@earendil-works/pi-coding-agent');
const { getModel, createAssistantMessageEventStream } = await import('@earendil-works/pi-ai/compat');
const pkg = process.env.GOAL_COMPARE_PATH || fileURLToPath(new URL('../../', import.meta.url));
const read = { name: 'read', arguments: { path: 'fixture' } };
const complete = { name: 'goal_complete', arguments: { summary: 'Read fixture; observed expected value 42.' } };
const wait = { name: 'goal_wait', arguments: { reason: 'CI completion notification' } };

async function host(t, plan, config = {}, codemode = false, ui) {
  writeFileSync(join(cwd, 'fixture'), '42');
  writeFileSync(join(agentDir, 'pi-goal.json'), JSON.stringify(config));
  const eventBus = sdk.createEventBus();
  const resourceLoader = new sdk.DefaultResourceLoader({ eventBus,
    cwd, agentDir, additionalExtensionPaths: [pkg],
    extensionFactories: codemode ? [sdk.createCodemodeExtension({ mode: 'only' })] : [],
  });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const { session } = await sdk.createAgentSession({
    cwd, agentDir, resourceLoader, sessionManager: sdk.SessionManager.inMemory(cwd),
    model: getModel('openai', 'gpt-4o'),
    ...(codemode && { settingsManager: sdk.SettingsManager.inMemory({ codemode: { mode: 'only' } }),
      tools: ['read', 'codemode', 'goal_*'] }),
  });
  t.after(() => session.dispose());
  const errors = [];
  await session.bindExtensions({ ...(ui && { mode: 'tui', uiContext: ui }), onError: e => errors.push(e) });
  const requests = [];
  const manager = session.sessionManager;
  const state = () => manager.getBranch().findLast(e => e.customType === 'pi-goal:v1')?.data;
  await session.modelRuntime.setRuntimeApiKey('openai', 'offline-fixture');
  session.agent.streamFunction = (model, context, options) => {
    options.signal?.throwIfAborted();
    const stream = createAssistantMessageEventStream();
    requests.push(context);
    const goal_id = state()?.id ?? manager.getBranch().findLast(e => e.customType === 'goal-state')?.data?.goal?.id;
    const step = plan.shift();
    const content = step instanceof Error ? [] : typeof step === 'string' || !step ? [{ type: 'text', text: step || 'Unexpected request' }]
      : [step].flat().map((call, i) => ({
          type: 'toolCall', id: 'call_' + requests.length + '_' + i, name: call.name,
          arguments: call.name.startsWith('goal_') ? { goal_id, ...call.arguments } : call.arguments,
        }));
    const stopReason = step instanceof Error ? 'error' : content[0].type === 'text' ? 'stop' : 'toolUse';
    const message = {
      role: 'assistant', content, stopReason, timestamp: Date.now(),
      api: model.api, provider: model.provider, model: model.id,
      usage: { input: 2, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 3,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    stream.push({ type: 'start', partial: message });
    if (step instanceof Error) stream.push({ type: 'error', reason: 'error', error: { ...message, errorMessage: step.message } });
    else stream.push({ type: 'done', reason: stopReason, message });
    stream.end();
    return stream;
  };
  async function command(args) {
    await session.prompt('/goal ' + args);
    if (process.env.GOAL_COMPARE_PATH) await new Promise(resolve => setTimeout(resolve, 100));
    await session.waitForIdle();
    assert.deepEqual(errors, []);
  }
  const query = () => {
    const replies = [];
    eventBus.emit('pi-goal:query', {
      session: session.extensionRunner.createContext().sessionManager, reply: value => replies.push(value),
    });
    assert.equal(replies.length, 1);
    return replies[0];
  };
  return { command, state, session, requests, manager, query, eventBus };
}

test('shared workload: read, verify, complete', async t => {
  const { command, requests, session } = await host(t, [read, complete], { completionSummary: { enabled: false } });
  await command('Read fixture and verify 42');
  const result = session.messages.find(m => m.role === 'toolResult' && m.toolName === 'goal_complete');
  assert.equal(result?.isError, false);
  assert.match(result.content[0].text, /observed expected value 42/);
  assert.equal(requests.length, 2);
});

test('real Pi loads the package and continues to verified completion', async t => {
  const { command, requests, state, session } = await host(t, ['working', read, complete]);
  await command('Read fixture and verify 42');
  assert.equal(requests.length, 3, JSON.stringify(session.messages).slice(-1500));
  assert.equal(state().status, 'complete');
  assert.equal(state().tokens, 9);
  assert.equal(state().turns, 2);
  assert.match(state().evidence, /42/);
  for (const ctx of requests) {
    assert.match(JSON.stringify(ctx.messages), new RegExp('goal_id: ' + state().id));
    assert.match(JSON.stringify(ctx.messages), /Only under the current active Goal contract/);
  }
  await command('pause');
  await command('resume');
  assert.equal(state().status, 'complete');
  assert.equal(requests.length, 3);
  await session.sendCustomMessage({ customType: 'external', content: 'unrelated request', display: false }, { triggerTurn: true });
  assert.doesNotMatch(JSON.stringify(requests.at(-1).messages), /Goal mode is active/);
});

test('mixed wait rejects every sibling; external message wakes once', async t => {
  const write = { name: 'write', arguments: { path: 'fixture', content: 'wrong' } };
  const { command, session, state, requests } = await host(t, [[write, wait], wait, read, complete]);
  await command('Wait for CI');
  assert.equal(requests.length, 2);
  assert.equal(state().status, 'waiting');
  assert.ok(state().deadline > Date.now());
  assert.equal(session.messages.filter(m => m.role === 'toolResult' && m.isError).length, 2);
  await command('status');
  assert.equal(state().status, 'waiting');
  await session.sendCustomMessage({ customType: 'ci', content: 'CI finished', display: true }, { triggerTurn: true });
  assert.equal(state().status, 'complete');
  assert.equal(state().turns, 3);
  assert.ok(session.messages.some(m => m.role === 'toolResult' && m.content[0]?.text === '42'));
});

test('verification rejects missing, contradictory and stale evidence', async t => {
  const stale = { ...complete, arguments: { ...complete.arguments, goal_id: 'stale' } };
  const failed = { ...complete, arguments: { summary: 'Checks failed; not verified.' } };
  const write = { name: 'write', arguments: { path: 'fixture', content: '42' } };
  const { command, state, session } = await host(t, [complete, read, failed, stale, write, complete, read, complete]);
  await command('Verify');
  assert.equal(state().status, 'complete');
  assert.equal(session.messages.filter(m => m.role === 'toolResult' && m.isError).length, 4);
});

test('limits include natural tool loops; exhausted budgets require an explicit increase', async t => {
  const { command, requests, state } = await host(t, [read, read, read, complete]);
  await command('--tokens 5 Read fixture');
  assert.equal(requests.length, 2);
  assert.equal(state().status, 'paused');
  assert.match(state().reason, /budget/);
  const old = state().id;
  await command('resume');
  await command('edit --tokens 1.5k Verify fixture');
  assert.equal(requests.length, 2);
  await command('resume');
  assert.notEqual(state().id, old);
  assert.equal(state().tokens, 12);
  assert.equal(state().status, 'complete');
});

test('automatic response allowance and no-progress guard', async t => {
  const { command, state, requests } = await host(t, [read, read, read, 'idle', 'idle'],
    { continuationLimits: { automaticTurns: 2, noProgressTurns: 2 } });
  await command('Verify');
  assert.equal(requests.length, 3);
  assert.match(state().reason, /response limit/);
  await command('resume');
  assert.equal(requests.length, 5);
  assert.match(state().reason, /No successful/);
});

test('blocker needs three attempts, evidence and explicit resume', async t => {
  const block = { name: 'goal_blocked', arguments: {
    repeated_turns: 3, reason: 'Grant access', evidence: 'Denied on three checks',
  } };
  const { command, state, session } = await host(t, [block, read, block, read, read, read, block, read, complete]);
  await command('Check access');
  assert.equal(state().status, 'blocked');
  assert.match(state().evidence, /Denied/);
  assert.equal(session.messages.filter(m => m.role === 'toolResult' && m.isError).length, 2);
  await command('pause');
  assert.equal(state().status, 'blocked');
  await command('resume');
  assert.equal(state().status, 'complete');
  await command('stop');
  assert.equal(state(), null);
});

test('real reload, timer cancellation, ownership query and tree restoration', async t => {
  const { command, query, session, manager, requests, eventBus } = await host(t, [wait, read, complete]);
  const attempt = { session: manager, group: 'agent-workflow', busy: false };
  const release = eventBus.on('workflow:mutex:v1', a => { a.busy = true; });
  await command('Verify');
  assert.equal(requests.length, 0);
  release();
  await command('Verify');
  const checkpoint = manager.getLeafId();
  eventBus.emit('workflow:mutex:v1', attempt);
  assert.equal(attempt.busy, true);
  assert.equal(query().ownsContinuation, true);
  await session.reload();
  assert.equal(query().goal.status, 'waiting');
  await command('pause');
  assert.equal(query().ownsContinuation, false);
  await command('clear');
  assert.equal(query().goal, undefined);
  await session.navigateTree(checkpoint, { summarize: false });
  assert.equal(query().goal.status, 'paused');
  assert.equal(query().goal.deadline, undefined);
  await session.reload();
  assert.equal(query().goal.status, 'paused');
  assert.equal(requests.length, 1);
});

test('deadline clamps to ten seconds, wakes once and cancels on pause', async t => {
  const short = { ...wait, arguments: { ...wait.arguments, resume_after_ms: 1 } };
  const { command, state, requests, session } = await host(t, [short, short]);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  await command('Check job');
  assert.equal(state().deadline, Date.now() + 10000);
  t.mock.timers.tick(9999);
  assert.equal(requests.length, 1);
  t.mock.timers.tick(1);
  await session.waitForIdle();
  assert.equal(requests.length, 2);
  assert.equal(state().turns, 1);
  await command('pause');
  t.mock.timers.tick(600000);
  assert.equal(requests.length, 2);
  assert.equal(state().status, 'paused');
});

test('wait without deadline requires a wake; stale ID cannot finish a resumed goal', async t => {
  const plan = [wait];
  const { command, state, requests } = await host(t, plan, { defaultWaitDelayMs: null });
  await command('Verify');
  assert.equal(state().deadline, undefined);
  plan.push(read, { ...complete, arguments: { ...complete.arguments, goal_id: state().id } }, complete);
  await command('resume');
  assert.equal(requests.length, 4);
  assert.equal(state().status, 'complete');
});

test('native abort pauses rather than restarting the objective', async t => {
  const { command, state, requests, session } = await host(t, [read]);
  session.subscribe(event => {
    if (event.type === 'message_start' && event.message.role === 'assistant') void session.abort();
  });
  await command('Verify');
  assert.equal(requests.length, 1);
  assert.equal(state().status, 'paused');
});

test('Codemode only keeps control tools model-only and counts nested checks', async t => {
  const script = { name: 'codemode', arguments: {
    code: 'if ("goal_complete" in tools) throw Error("nested control exposed"); return await tools.read({path:"fixture"})',
  } };
  const { command, state, session } = await host(t, [script, complete], {}, true);
  await command('Verify');
  const result = session.messages.find(m => m.role === 'toolResult' && m.toolName === 'codemode');
  assert.equal(result?.isError, false, JSON.stringify(result));
  assert.equal(state().status, 'complete');
  assert.match(state().observation, /^read:/);
});

test('provider failure never continues or claims completion', async t => {
  const { command, requests, state } = await host(t, [new Error('invalid fixture input')]);
  await command('Verify');
  assert.equal(requests.length, 1);
  assert.equal(state().status, 'paused');
  assert.match(state().reason, /error/);
});

test('shared workload: one wait, pause and clear without another request', async t => {
  const { command, requests, session } = await host(t, [wait]);
  await command('Wait for CI');
  const result = session.messages.find(m => m.role === 'toolResult' && m.toolName === 'goal_wait');
  assert.equal(result?.isError, false);
  await command('pause');
  await command('clear');
  assert.equal(requests.length, 1);
});

test('a failed outer Codemode script invalidates a successful nested read', async t => {
  const nested = code => ({name:'codemode', arguments:{code}});
  const inspect = 'await tools.read({path:"fixture"});';
  const { command, session, state } = await host(t, [
    nested(inspect + ' throw Error("not verified")'), complete, nested(inspect), complete,
  ], {}, true);
  await command('Verify the fixture');
  const decisions = session.messages.filter(m => m.role === 'toolResult' && m.toolName === 'goal_complete');
  assert.deepEqual(decisions.map(m => m.isError), [true, false]);
  assert.equal(state().status, 'complete');
});

test('native Goal menu keeps objectives literal and rejects stale confirmations', async t => {
  const replies = [], notices = [];
  const dialog = async (...args) => {
    const answer = replies.shift();
    return typeof answer === 'function' ? answer(...args) : answer;
  };
  const { command, state, requests, manager } = await host(t, [wait, read, complete],
    {defaultWaitDelayMs:null}, false, {
      select:dialog, editor:dialog, confirm:dialog, notify:text => notices.push(text), setStatus(){}, setWidget(){},
    });
  async function menu(...steps) {
    replies.push(...steps);
    await command('');
    assert.equal(replies.length, 0);
  }
  await menu(undefined);
  await menu('Limits');
  assert.match(notices.at(-1), /Default wait: off/);
  await menu('Start', undefined);
  assert.equal(requests.length, 0);
  await menu('Start', 'clear');
  assert.equal(state().objective, 'clear');
  assert.equal(state().status, 'waiting');
  await menu('Pause');
  await menu('Edit', (_title, previous) => {
    assert.equal(previous, 'clear');
    return 'Read fixture';
  });
  assert.equal(state().status, 'paused');
  assert.equal(state().objective, 'Read fixture');
  await menu('Clear', false);
  await menu('Clear', () => {
    manager.appendCustomEntry('changed', {});
    return true;
  });
  assert.match(notices.at(-1), /Goal changed/);
  assert.equal(state().status, 'paused');
  assert.equal(requests.length, 1);
  await menu('Resume');
  assert.equal(state().status, 'complete');
  await menu((_title, choices) => {
    assert.deepEqual(choices, ['Status', 'Limits', 'Start', 'Clear']);
    return 'Status';
  });
  assert.match(notices.at(-1), /observed expected value 42/);
  await menu('Clear', true);
  assert.equal(state(), null);
  assert.equal(requests.length, 3);
});

test('progress alone never starts a goal; checklist churn cannot prolong an active one', async t => {
  const report = { name: 'update_progress', arguments: { steps: [{ text: 'Check', status: 'pending' }] } };
  const h = await host(t, [report, 'done', report, report, report, read]);
  await h.session.prompt('List steps');
  assert.equal(h.requests.length, 2);
  assert.equal(h.state(), undefined);
  assert.equal(h.session.messages.find(m => m.toolName === 'update_progress')?.isError, false);
  await h.command('Verify fixture');
  assert.equal(h.state().status, 'paused');
  assert.equal(h.requests.length, 5);
  assert.equal(h.state().reason, 'No successful work');
});

test('saved Plan approval is explicit, branch-local, bounded and literal', async t => {
  const key = 'tahabakhit:plan:v1';
  const notices = [], confirmations = [], answers = [];
  const h = await host(t, [read, complete], {}, false, {
    setStatus(){}, setWidget(){}, notify: text => notices.push(text),
    async confirm(_, text) { confirmations.push(text); return answers.shift()?.(); },
  });
  const save = plan => h.manager.appendCustomEntry(key, { phase: 'saved', plan });
  const start = () => h.command('--from-plan');
  save('Old proposal');
  h.manager.appendCustomEntry(key, { phase: 'ready', plan: 'Not saved' });
  await start();
  assert.match(notices.at(-1), /save first/);
  save('x'.repeat(4001));
  await start();
  assert.match(notices.at(-1), /too long/);
  assert.equal(confirmations.length, 0);
  save('First');
  answers.push(() => false, () => { save('/goal clear'); return true; }, () => true);
  await start();
  await start();
  assert.equal(h.requests.length, 0);
  assert.equal(h.state(), undefined);
  await start();
  assert.equal(h.state().objective, confirmations.at(-1));
  assert.match(h.state().objective, /\/goal clear$/);
  assert.equal(h.state().status, 'complete');
});

test('failed checks allow a single blocker report and preserve multiline dashboard evidence', async t => {
  const denied = { name: 'read', arguments: { path: 'missing' } };
  const block = { name: 'goal_blocked', arguments: {
    repeated_turns: 3, reason: 'Supply the fixture', evidence: 'Missing on three checks',
  } };
  const notices = [];
  const h = await host(t, [denied, denied, denied, block], {}, false, {
    setStatus(){}, setWidget(){}, notify: text => notices.push(text),
  });
  await h.command('Check required fixture');
  assert.equal(h.state().status, 'blocked');
  assert.equal(h.requests.length, 4);
  await h.session.prompt('/flow');
  assert.match(notices.at(-1), /\nSupply the fixture\nMissing on three checks\n/);
});

test('blocker reporting cannot extend repeated failures or bypass response limits', async t => {
  const denied = { name: 'read', arguments: { path: 'missing' } };
  for (const cap of [2, 25]) {
    const h = await host(t, Array(6).fill(denied), { continuationLimits: { automaticTurns: cap } });
    await h.command('Check fixture');
    assert.equal(h.state().status, 'paused');
    assert.equal(h.requests.length, cap === 2 ? 3 : 4);
  }
});

test('tree navigation from a waiting goal restores read-only planning without a stale lock', async t => {
  const notices = [];
  const h = await host(t, [wait], { defaultWaitDelayMs: null }, false, {
    setStatus(){}, setWidget(){}, notify: text => notices.push(text), confirm: async () => true,
  });
  await h.session.prompt('/plan start');
  const planning = h.manager.getLeafId();
  await h.session.prompt('/plan exit');
  h.manager.appendCustomEntry('tahabakhit:plan:v1', { phase: 'saved', plan: 'Verify fixture' });
  await h.command('--from-plan');
  assert.equal(h.state().status, 'waiting');
  await h.session.navigateTree(planning, { summarize: false });
  assert.equal(h.query().goal, undefined);
  const gate = name => h.session.extensionRunner.emitToolCall({
    type: 'tool_call', toolName: name, input: { path: 'fixture' }, toolCallId: name,
  });
  assert.ok(!(await gate('read'))?.block, notices.join('\n'));
  assert.equal((await gate('write')).block, true);
});

test('an overstated blocker count is bounded by observed attempts without losing the report', async t => {
  const missing = { name: 'read', arguments: { path: 'missing' } };
  const block = { name: 'goal_blocked', arguments: {
    repeated_turns: 4, reason: 'Provide the fixture', evidence: 'File not found on each inspection',
  } };
  const h = await host(t, [missing, missing, missing, block]);
  await h.command('Verify missing fixture');
  assert.equal(h.state().status, 'blocked');
  assert.equal(h.state().repeatedTurns, 3);
  assert.equal(h.state().evidence, block.arguments.evidence);
  assert.equal(h.requests.length, 4);
});

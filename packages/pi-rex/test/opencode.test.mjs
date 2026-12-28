import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { emptyOpenCode, openCodeTurn, workingOpenCode } from '../src/opencode.js';
import { reviewSpec } from '../src/review-files.js';

const task = { id: randomUUID(), harness: 'opencode', target: { provider: 'mock', model: 'fixture' }, adversarial: true };
const job = { ...task, ...reviewSpec(task, { agent: '/fixture', opencode: '/opt/bin/opencode' }, '+private diff\n') };
const model = () => ({ id: 'fixture', providerID: 'mock', variant: 'default' });

function transcript() {
  return {
    info: { id: job.openCodeID, location: { directory: job.directory }, agent: 'build', model: model(), outcome: 'succeeded' },
    messages: [
      { id: 'msg_user', type: 'user', files: [], agents: [], text: job.prompt + ' ' },
      { id: 'msg_reply', type: 'assistant', agent: 'build', model: model(), time: { completed: 42 },
        finish: 'stop', rawFinish: 'stop', content: [{ type: 'reasoning', text: 'private' }, { type: 'text', text: 'finding' }] },
      { id: 'msg_idle', type: 'idle', outcome: 'succeeded' },
    ],
  };
}

test('OpenCode isolates config and UI state without passing evidence or credentials in the layout', () => {
  const { command, env, cwd, shell } = job.layout.block.options;
  assert.deepEqual(command, ['/opt/bin/opencode', '--standalone', '--session', job.openCodeID]);
  assert.match(job.openCodeID, /^ses_[a-f0-9]{26}$/);
  assert.equal(shell, 'none');
  assert.equal(cwd, job.directory);
  assert.equal(env.XDG_STATE_HOME, job.directory);
  assert.equal(env.OPENCODE_CONFIG_DIR, job.directory + '/config');
  assert.equal(env.OPENCODE_CONFIG, '');
  assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT), {
    model: 'mock/fixture', enabled_providers: ['mock'], permission: { '*': 'deny' }, agent: { title: { disable: true } },
  });
  assert.doesNotMatch(JSON.stringify(job.layout), /private diff|apiKey|API_KEY/);
  assert.match(job.prompt, /counterexamples/);
});

test('OpenCode pre-submit verification requires an empty session at the pinned model and directory', () => {
  const data = transcript();
  assert.equal(emptyOpenCode(data, job), false);
  delete data.info.outcome;
  data.messages = [];
  assert.ok(emptyOpenCode(data, job));
  for (const changed of [{ id: 'ses_other' }, { time: { busy: 22 } }, { parentID: 'parent' },
    { location: { directory: '/elsewhere' } }, { model: { ...model(), id: 'fallback' } }]) {
    assert.equal(emptyOpenCode({ ...data, info: { ...data.info, ...changed } }, job), false);
  }
});

test('OpenCode verifies one completed exported answer, not merely the return to idle', () => {
  const data = transcript();
  const expected = { state: 'answered', turn: 'msg_user', entry: 'msg_reply', answer: 'finding' };
  assert.deepEqual(openCodeTurn(data, job), expected);
  data.messages[0].text = job.prompt;
  assert.deepEqual(openCodeTurn(data, job), expected);
  data.info.outcome = 'failed';
  assert.deepEqual(openCodeTurn(data, job), { state: 'failed' });
  data.messages.push({ type: 'user' });
  assert.deepEqual(openCodeTurn(data, job), { state: 'taken-over' });
});

test('OpenCode rejects substitutions, extra evidence, continuations and ambiguous exports', () => {
  for (const change of [
    d => d.info.id += 'x',
    d => d.info.model.id = 'fallback',
    d => d.messages[0].text += 'x',
    d => d.messages[0].agents.push('another'),
    d => d.messages[0].files.push('another'),
    d => d.messages[1].model.providerID = 'other',
    d => d.messages[1].content.push({ type: 'tool' }),
    d => d.messages[1].finish = 'length',
    d => d.messages[1].rawFinish = 'content_filter',
    d => delete d.messages[1].time.completed,
    d => d.messages[2].outcome = 'failed',
    d => d.messages[2].id = d.messages[1].id,
    d => d.messages.pop(),
    d => d.messages.splice(2, 0, d.messages[1]),
  ]) {
    const data = transcript();
    change(data);
    assert.deepEqual(openCodeTurn(data, job), { state: 'uncertain' }, String(change));
  }
});

test('OpenCode interruption requires one pending input in the exact busy session', () => {
  const pending = () => {
    const data = transcript();
    delete data.info.outcome;
    data.info.time = { busy: 42 };
    data.messages.length = 1;
    return data;
  };
  assert.equal(workingOpenCode(pending(), job), true);
  for (const change of [
    d => delete d.info.time.busy,
    d => d.info.id += 'x',
    d => d.info.model.id = 'fallback',
    d => d.info.outcome = 'failed',
    d => d.messages[0].text += 'follow up',
    d => d.messages[0].agents.push('extra'),
    d => d.messages[0].files.push('extra'),
    d => d.messages.push(transcript().messages[1]),
    d => d.messages.push(d.messages[0]),
    d => d.messages.pop(),
  ]) {
    const data = pending();
    change(data);
    assert.equal(workingOpenCode(data, job), false, String(change));
  }
});

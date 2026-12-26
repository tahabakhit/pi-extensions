import assert from 'node:assert/strict';
import test from 'node:test';
import rex from '../src/index.js';

function setup(t) {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  delete process.env.REX_SESSION;
  delete process.env.REX_BLOCK;
  const handlers = {};
  const calls = [];
  const warnings = [];
  const ctx = { cwd: '/project', hasUI: true, ui: { notify: (...args) => warnings.push(args) } };
  const pi = {
    on: (name, handler) => { handlers[name] = handler; },
    exec: async (...args) => {
      calls.push(args);
      return { code: 0, stdout: '  pane context\n' };
    },
  };
  rex(pi);
  return {
    pi, calls, warnings,
    start: () => handlers.session_start({}, ctx),
    prompt: () => {
      const sections = { other: 'keep' };
      handlers.before_agent_start({ systemPromptOptions: { sections } });
      return sections;
    },
  };
}

test('outside Rex, no process or prompt change', async t => {
  const hook = setup(t);
  await hook.start();
  assert.deepEqual(hook.calls, []);
  assert.deepEqual(hook.prompt(), { other: 'keep' });
});

test('requests context once per session without naming and preserves other sections', async t => {
  const hook = setup(t);
  process.env.REX_BLOCK = 'pane';
  await hook.start();
  for (let i = 0; i < 2; i++) assert.deepEqual(hook.prompt(), { other: 'keep', rex: 'pane context' });
  assert.deepEqual(hook.calls, [[
    'rex', ['__internal', 'session-start', '--agent', 'pi', '--feature-session-naming=false'],
    { cwd: '/project', timeout: 2000, maxBuffer: 65536 },
  ]]);
  delete process.env.REX_BLOCK;
  await hook.start();
  assert.equal(hook.prompt().rex, undefined);
});

test('failed, partial and empty responses never reuse the previous pane', async t => {
  const hook = setup(t);
  process.env.REX_SESSION = 'session';
  await hook.start();
  assert.equal(hook.prompt().rex, 'pane context');
  for (const result of [{ code: 1 }, { killed: true }, { truncated: true }, { stdout: ' ' }, null]) {
    hook.pi.exec = async () => {
      if (!result) throw new Error('ENOENT');
      return { code: 0, stdout: 'partial', ...result };
    };
    await hook.start();
    assert.equal(hook.prompt().rex, undefined);
  }
  assert.equal(hook.warnings.length, 4);
});

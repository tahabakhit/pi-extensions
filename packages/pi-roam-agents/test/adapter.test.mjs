import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { register } from '../src/index.js';
import { call } from '../src/socket.js';

const pong = { plugin: 'tahabakhit.workers', version: 1 };
async function fixture(t, handler, ping = () => pong, trusted = true) {
  let command;
  const notices = [];
  const events = {}, tools = {}, entries = [], reports = [], requests = [];
  const ctx = {
    cwd: process.cwd(), isProjectTrusted: () => trusted,
    sessionManager: { getSessionId: () => 'fixture', getBranch: () => entries },
    ui: { notify: message => notices.push(message) },
  };
  register({
    on: (name, f) => events[name] = f,
    registerTool: def => tools[def.name.slice(6)] = def,
    registerCommand(name, def) { assert.equal(name, 'agents'); command = def; },
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    sendMessage: msg => reports.push(msg),
  }, async (args, signal) => {
    if (args.action === 'ping') {
      assert.deepEqual(args, { action: 'ping' });
      return ping(signal);
    }
    requests.push(args);
    return handler(args, signal);
  }, 2);
  await events.session_start({}, ctx);
  t.after(() => events.session_shutdown());
  return { events, ctx, entries, requests, reports, notices, tools,
    check: () => command.handler('check', ctx),
    invoke: async (tool, args, signal) => (await tools[tool].execute('test', args, signal, null, ctx)).structuredContent };
}

function worker() {
  let current;
  return a => {
    if (a.action === 'stop') return { stopped: true };
    if (a.action === 'status') return { ...current, state: 'completed', text: 'answer' };
    current = { name: a.name, id: a.id, request: a.request, session: 'test', state: 'submitted' };
    return current;
  };
}

const args = { name: 'review', task: 'test job' };
test('fresh task, follow-up, disk restore, stop and scope isolation', async t => {
  const f = await fixture(t, worker());
  const first = await f.invoke('spawn', args);
  assert.equal(first.text, 'answer');
  await f.events.session_start({}, f.ctx);
  const next = await f.invoke('send', { name: args.name, message: 'more' });
  assert.equal(first.id, next.id);
  assert.notEqual(first.request, next.request);
  assert.equal((await f.invoke('stop', args)).stopped, true);
  assert.equal(f.reports.length, 0);
  assert.doesNotMatch(JSON.stringify(f.entries), /test job|answer/);
  await assert.rejects(f.invoke('spawn', args), /Name exists/);
  f.ctx.sessionManager.getSessionId = () => 'different';
  await f.events.session_start({}, f.ctx);
  assert.deepEqual((await f.invoke('list', {})).workers, []);
  await assert.rejects(f.invoke('send', { name: args.name, message: 'more' }), /Unknown worker/);
});

test('untrusted workspaces never launch a worker', async t => {
  const f = await fixture(t, worker());
  f.ctx.isProjectTrusted = () => false;
  await assert.rejects(f.invoke('spawn', args), /trusted/);
  assert.equal(f.requests.length, 0);
});

test('uncertain submission retains handle and prevents duplicate spawn', async t => {
  const f = await fixture(t, () => { throw Error('connection lost'); });
  await assert.rejects(f.invoke('spawn', args), /unconfirmed/);
  await assert.rejects(f.invoke('spawn', args), /Name exists/);
  assert.equal(f.requests.length, 1);
});

test('background completion delivers once and does not cross session replacement', async t => {
  const f = await fixture(t, worker());
  await f.invoke('spawn', { ...args, wait: false });
  await delay(10);
  assert.equal(f.reports.length, 1);
  const g = await fixture(t, async a => {
    if (a.action === 'status') await delay(15);
    return { ...a, state: 'completed' };
  });
  await g.invoke('spawn', { ...args, wait: false });
  g.events.session_shutdown();
  await delay(25);
  assert.equal(g.reports.length, 0);
});

test('local client frames the command and accepts a fragmented response', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roam-'));
  const server = createServer(s => s.once('data', raw => {
    assert.deepEqual(JSON.parse(raw), { kind: 'command', name: 'cli-workers', args: { action: 'check' } });
    s.write('{"kind":"answer",');
    s.end('"value":{"ok":true}}\n');
  }));
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  server.listen(join(dir, 'server.sock'));
  await once(server, 'listening');
  assert.deepEqual(await call({ action: 'check' }, undefined, dir), { ok: true });
});

test('failed send preserves the earlier answer across reload without claiming success', async t => {
  const serve = worker();
  const f = await fixture(t, a => {
    if (a.action === 'send') throw Error('offline');
    return serve(a);
  });
  const first = await f.invoke('spawn', args);
  await assert.rejects(f.invoke('send', { name: args.name, message: 'more' }), /unconfirmed/);
  await f.events.session_start({}, f.ctx);
  const status = await f.invoke('status', args);
  assert.equal(status.state, 'unconfirmed');
  assert.equal(status.previous.request, first.request);
  assert.equal(status.previous.text, 'answer');
  assert.equal(status.text, undefined);
});

test('lost acknowledgement reconciles when Roam accepted the new request', async t => {
  const serve = worker();
  const f = await fixture(t, a => {
    const result = serve(a);
    if (a.action === 'send') throw Error('connection lost');
    return result;
  });
  const first = await f.invoke('spawn', args);
  await assert.rejects(f.invoke('send', { name: args.name, message: 'more' }), /unconfirmed/);
  const status = await f.invoke('status', args);
  assert.equal(status.state, 'completed');
  assert.notEqual(status.request, first.request);
});

test('no worker tools until a matching local plugin responds; check recovers and withdraws them', async t => {
  let answer;
  const f = await fixture(t, () => ({ version: 1 }), () => answer);
  assert.deepEqual(f.tools, {});
  for (answer of [{ version: 1 }, { ...pong, version: 2 }, { ...pong, plugin: 'other' }]) {
    await f.check();
    assert.match(f.notices.at(-1), /unavailable/);
    assert.deepEqual(f.tools, {});
  }
  answer = pong;
  await f.check();
  assert.deepEqual(Object.keys(f.tools).sort(), ['list', 'send', 'spawn', 'status', 'stop']);
  assert.ok(Object.values(f.tools).every(tool => tool.exposure === 'deferred'));
  assert.deepEqual(f.requests, [{ action: 'check' }]);
  answer = undefined;
  await f.events.before_agent_start({}, f.ctx);
  assert.ok(Object.values(f.tools).every(tool => tool.exposure === 'hidden'));
  answer = pong;
  await f.check();
  assert.ok(Object.values(f.tools).every(tool => tool.exposure === 'deferred'));
  answer = undefined;
  await assert.rejects(f.invoke('spawn', args), /unavailable/);
  assert.ok(Object.values(f.tools).every(tool => tool.exposure === 'hidden'));
  assert.deepEqual(f.requests, [{ action: 'check' }, { action: 'check' }]);
  assert.equal(f.entries.length, 0);
});

test('no startup probe in untrusted projects and no registration after shutdown', async t => {
  let count = 0;
  const f = await fixture(t, worker(), () => { count++; return pong; }, false);
  await f.check();
  assert.equal(count, 0);
  assert.deepEqual(f.tools, {});
  let resolve;
  const g = await fixture(t, worker(), () => { throw Error('missing'); });
  assert.deepEqual(g.tools, {});
  const pending = new Promise(done => { resolve = done; });
  let live = false;
  const h = await fixture(t, worker(), () => live ? pending : undefined);
  live = true;
  const checking = h.check();
  h.events.session_shutdown();
  resolve(pong);
  await checking;
  assert.deepEqual(h.tools, {});
  assert.deepEqual(h.requests, []);
});

test('cancelling during the preflight leaves no reserved name and never submits the task', async t => {
  const controller = new AbortController();
  let checks = 0;
  const f = await fixture(t, worker(), () => {
    if (++checks === 2) controller.abort();
    return pong;
  });
  await assert.rejects(f.invoke('spawn', args, controller.signal), { name: 'AbortError' });
  assert.deepEqual(f.entries, []);
  assert.deepEqual(f.requests, []);
  assert.equal((await f.invoke('spawn', args)).state, 'completed');
});

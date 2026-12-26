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

function fixture(t, handler) {
  const events = {}, tools = {}, entries = [], reports = [], requests = [];
  const ctx = {
    cwd: process.cwd(), isProjectTrusted: () => true,
    sessionManager: { getSessionId: () => 'fixture', getBranch: () => entries },
    ui: { notify: () => {} },
  };
  register({
    on: (name, f) => events[name] = f,
    registerTool: def => tools[def.name.slice(6)] = def,
    registerCommand() {},
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    sendMessage: msg => reports.push(msg),
  }, async (args, signal) => {
    requests.push(args);
    return handler(args, signal);
  }, 2);
  events.session_start({}, ctx);
  t.after(() => events.session_shutdown());
  return { events, ctx, entries, requests, reports,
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
  const f = fixture(t, worker());
  const first = await f.invoke('spawn', args);
  assert.equal(first.text, 'answer');
  f.events.session_start({}, f.ctx);
  const next = await f.invoke('send', { name: args.name, message: 'more' });
  assert.equal(first.id, next.id);
  assert.notEqual(first.request, next.request);
  assert.equal((await f.invoke('stop', args)).stopped, true);
  assert.equal(f.reports.length, 0);
  assert.doesNotMatch(JSON.stringify(f.entries), /test job|answer/);
  await assert.rejects(f.invoke('spawn', args), /Name exists/);
  f.ctx.sessionManager.getSessionId = () => 'different';
  f.events.session_start({}, f.ctx);
  assert.deepEqual((await f.invoke('list', {})).workers, []);
  await assert.rejects(f.invoke('send', { name: args.name, message: 'more' }), /Unknown worker/);
});

test('untrusted workspaces never launch a worker', async t => {
  const f = fixture(t, worker());
  f.ctx.isProjectTrusted = () => false;
  await assert.rejects(f.invoke('spawn', args), /trusted/);
  assert.equal(f.requests.length, 0);
});

test('uncertain submission retains handle and prevents duplicate spawn', async t => {
  const f = fixture(t, () => { throw Error('connection lost'); });
  await assert.rejects(f.invoke('spawn', args), /unconfirmed/);
  await assert.rejects(f.invoke('spawn', args), /Name exists/);
  assert.equal(f.requests.length, 1);
});

test('background completion delivers once and does not cross session replacement', async t => {
  const f = fixture(t, worker());
  await f.invoke('spawn', { ...args, wait: false });
  await delay(10);
  assert.equal(f.reports.length, 1);
  const g = fixture(t, async a => {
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
  const f = fixture(t, a => {
    if (a.action === 'send') throw Error('offline');
    return serve(a);
  });
  const first = await f.invoke('spawn', args);
  await assert.rejects(f.invoke('send', { name: args.name, message: 'more' }), /unconfirmed/);
  f.events.session_start({}, f.ctx);
  const status = await f.invoke('status', args);
  assert.equal(status.state, 'unconfirmed');
  assert.equal(status.previous.request, first.request);
  assert.equal(status.previous.text, 'answer');
  assert.equal(status.text, undefined);
});

test('lost acknowledgement reconciles when Roam accepted the new request', async t => {
  const serve = worker();
  const f = fixture(t, a => {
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

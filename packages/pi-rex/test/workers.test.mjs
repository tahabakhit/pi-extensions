import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { subscribe } from '../src/events.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, realpath, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { workers } from '../src/workers.js';

const anchor = 'block:00000000-0000-0000-0000-000000000001';
const block = anchor.replace(/1$/, '2');
const info = { block_id: anchor, session_id: anchor.replace('block', 'session'), window_id: anchor.replace('block', 'window'),
  instance_id: 'instance', host_id: 'local', endpoint: 'unix:///fixture.sock' };
const answer = 'Finding\n' + '界'.repeat(25000) + '\nend';
const status = { state: 'done', app: 'pi', updated_at: '2026-01-01T12:00:00Z', owner: { pid: 99 } };
const json = data => ({ code: 0, stdout: JSON.stringify(data) });

async function setup(t, harness = 'pi') {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'rex-worker-')));
  const branch = [], notices = [], messages = [], closes = [], splits = [];
  const ctx = {
    cwd, mode: 'tui', model: { provider: 'mock', id: 'fixture' }, isIdle: () => true, isProjectTrusted: () => true,
    sessionManager: { getSessionId: () => 'parent', getBranch: () => branch, getLeafId: () => 'branch' },
    ui: { notify: text => notices.push(text), confirm: async () => true },
  };
  const hax = harness === 'hax';
  const sent = [];
  if (hax) {
    const env = { ...process.env };
    t.after(() => { process.env = env; });
    process.env.HAX_PROVIDER = 'openai-compatible';
    process.env.HAX_MODEL = 'fixture';
  }
  const h = { branch, notices, messages, closes, splits, sent, ctx, keys: [],
    status: hax ? { ...status, app: 'hax', state: 'idle' } : status, patch: 'diff --git a/file b/file\n+private change\n',
    size: { owner: null, desired: [] }, focus: anchor, pid: 99 };
  function emit(state, id = block) {
    h.receive({ type: 'block_event', payload: { block_id: id, name: 'program_status_changed',
      payload: { id: '', record: { ...h.status, state } } } });
  }
  const pi = {
    appendEntry: (customType, data) => branch.push({ type: 'custom', customType, data }),
    sendMessage: (message, options) => {
      messages.push({ message, options });
      if (!h.drop) branch.push({ type: 'custom_message', ...message });
    },
    exec: async (cmd, args) => {
      if (cmd === 'git') return { code: 0, stdout: args[0] === 'diff' ? h.patch : 'a'.repeat(40) };
      if (args.includes('describe')) return json({ name: 'session.new_split', input_schema: {
        properties: { anchor_id: {}, focus: {}, layout: {}, idempotency_key: {} },
      } });
      if (args.includes('session.new_split')) {
        const split = JSON.parse(args.at(-1));
        splits.push(split);
        const { label, options } = split.layout.block;
        h.pane = { label, flavor: split.layout.block.flavor, block_id: block, window_id: info.window_id,
          host_id: info.host_id, placement: 'placed' };
        if (hax) {
          h.workerCwd = options.cwd;
          h.id = label.slice(-8);
          emit('idle');
          return json({ anchor_id: anchor, block_ids: [block] });
        }
        const argv = options.command;
        const dir = argv[argv.indexOf('--session-dir') + 1];
        const session = argv[argv.indexOf('--session-id') + 1];
        h.id = session.slice(0, 8);
        const file = argv.at(-2).slice(1);
        const content = '<file name="' + file + '">\n' + await readFile(file, 'utf8') + '\n</file>\n' + argv.at(-1);
        const entries = [
          { type: 'session', version: 3, id: session, cwd },
          { type: 'message', id: 'user', parentId: null, message: { role: 'user', content } },
          { type: 'message', id: 'reply', parentId: 'user', message: { role: 'assistant', provider: 'mock',
            model: 'fixture', stopReason: 'stop', content: [{ type: 'text', text: answer }] } },
        ];
        h.file = join(dir, 'fixture.jsonl');
        h.data = entries.map(e => JSON.stringify(e)).join('\n') + '\n';
        await writeFile(h.file, h.data);
        if (h.fast) { emit('working'); emit('done'); }
        if (h.lostLaunch) return { code: 1 };
        return json({ anchor_id: anchor, block_ids: [block] });
      }
      if (args.includes('send-key')) {
        h.keys.push(args);
        return h.lostKey ? { code: 1 } : { code: 0, stdout: '' };
      }
      if (args.includes('block.close')) {
        closes.push(JSON.parse(args.at(-1)));
        return h.lostClose ? { code: 1 } : json({ block_id: block });
      }
      if (args.includes('ls')) return json({ blocks: [h.pane] });
      if (args.includes('inspect')) return json({ session_id: info.session_id,
        windows: [{ window_id: info.window_id, focused_block_id: h.focus }] });
      if (args.at(-1) === 'size') return json(h.size);
      if (args.at(-1) === 'process') return json({ child: { pid: h.pid, cwd: h.workerCwd ?? cwd, path: h.path ?? '/fixture/hax' }, foreground: { pid: h.pid } });
      if (args.at(-1) === 'program_status') return json({ records: [h.status] });
      throw new Error('Unexpected Rex operation');
    },
  };
  const manager = workers(pi, {
    host: async () => ({ cli: '/fixture/pi', agent: cwd, hax: '/fixture/hax' }),
    send: async job => {
      sent.push(job.prompt);
      if (h.lostInput) throw new Error('unknown delivery');
    },
    listen: async (_, signal, receive, lost) => Object.assign(h, { receive, lost, signal }),
  });
  t.after(async () => { manager.reset(); await rm(cwd, { recursive: true, force: true }); });
  return Object.assign(h, { manager, emit,
    start: (scope = 'working changes', call) => manager.start(ctx, { scope, harness }, info, async () => true, call),
    action: cmd => manager.action(ctx, cmd, h.id),
    wait: async match => {
      for (let i = 0; i < 100 && !notices.some(n => match.test(n)); i++) await delay(5);
      assert.ok(notices.some(n => match.test(n)), notices.join('\n'));
    },
  });
}

test('subscribes before launch, delivers a fast answer once, requires confirmation to close exactly its block', async t => {
  const h = await setup(t);
  h.fast = true;
  await h.start();
  await h.wait(/finish/);
  const [split] = h.splits;
  assert.equal(split.focus, false);
  assert.equal(split.anchor_id, anchor);
  assert.equal(split.layout.block.options.shell, 'none');
  assert.ok(split.layout.block.options.command.includes('read,grep,find,ls'));
  assert.doesNotMatch(JSON.stringify(split), /private change/);
  assert.equal(h.branch[0].data.branch, 'branch');
  assert.equal(h.branch[0].data.parent, 'parent');
  h.emit('done');
  h.emit('working', anchor);
  assert.equal(h.messages.length, 1);
  assert.ok(h.messages[0].message.content.endsWith(answer));
  assert.deepEqual(h.messages[0].options, { triggerTurn: false });
  assert.equal(h.closes.length, 0);
  h.ctx.ui.confirm = async () => false;
  await h.action('finish');
  assert.equal(h.closes.length, 0);
  h.ctx.ui.confirm = async () => true;
  await Promise.all([h.action('finish'), h.action('finish')]);
  assert.deepEqual(h.closes, [{ session_id: info.session_id, block_id: block, keep_last: true }]);
  assert.ok(h.signal.aborted);
  assert.match(h.manager.rows(h.ctx)[0], /closed/);
});

test('busy parent defers delivery and staged worker does not read unstaged files', async t => {
  const h = await setup(t);
  await h.start('--staged');
  assert.ok(h.splits[0].layout.block.options.command.includes('--no-tools'));
  h.ctx.isIdle = () => false;
  h.emit('working'); h.emit('done');
  await h.wait(/collect/);
  assert.equal(h.messages.length, 0);
  h.ctx.isIdle = () => true;
  await h.action('collect');
  assert.equal(h.messages.length, 1);
  await h.action('handoff');
  await h.action('finish');
  assert.equal(h.closes.length, 0);
});

test('blocked, failed, stale, interrupted or handed off workers never deliver late results', async t => {
  for (const reason of ['blocked', 'error', 'done', 'disconnect', 'handoff', 'owner', 'reload']) {
    const h = await setup(t);
    await h.start();
    if (reason === 'reload') h.manager.reset();
    else if (reason === 'disconnect') h.lost();
    else if (reason === 'handoff') await h.action('handoff');
    else if (reason === 'owner') h.receive({ type: 'block_owner_changed', payload: { block_id: block, owner: 'client' } });
    else h.emit(reason);
    assert.ok(h.signal.aborted, reason);
    h.emit('working'); h.emit('done');
    assert.match(h.manager.rows(h.ctx)[0], /unmonitored/);
    await h.action('finish');
    assert.equal(h.splits.length, 1);
    assert.equal(h.messages.length + h.closes.length, 0);
    h.ctx.sessionManager.getSessionId = () => 'different';
    assert.deepEqual(h.manager.rows(h.ctx), []);
  }
});

test('unconfirmed delivery and changes during acknowledgement veto closure', async t => {
  for (const change of ['drop', 'focus', 'revision', 'pid', 'owner', 'receipt', 'transcript', 'handoff', 'disconnect']) {
    const h = await setup(t);
    h.fast = true;
    h.drop = change === 'drop';
    await h.start();
    await h.wait(h.drop ? /delivery unconfirmed/ : /finish/);
    h.ctx.ui.confirm = async () => {
      if (change === 'focus') h.focus = block;
      if (change === 'revision') h.patch += 'different';
      if (change === 'pid') h.pid++;
      if (change === 'owner') h.size.owner = 'other';
      if (change === 'receipt') h.branch.find(e => e.type === 'custom_message').content = 'partial';
      if (change === 'transcript') await writeFile(h.file, h.data.replace('Finding', 'Changed'));
      if (change === 'handoff') h.emit('working');
      if (change === 'disconnect') h.lost();
      return true;
    };
    await h.action('finish');
    assert.equal(h.closes.length, 0, change);
    assert.ok(h.signal.aborted, change);
  }
});

test('cancellation and ambiguous replies never cause fallback or a repeated mutation', async t => {
  const h = await setup(t);
  h.ctx.ui.confirm = async () => false;
  await h.start();
  assert.equal(h.splits.length, 0);
  h.ctx.ui.confirm = async () => true;
  h.lostLaunch = true;
  await h.start();
  assert.equal(h.splits.length, 1);
  assert.ok(h.signal.aborted);
  const j = await setup(t);
  j.lostClose = j.fast = true;
  await j.start();
  await j.wait(/finish/);
  await j.action('finish');
  await j.action('finish');
  assert.equal(j.closes.length, 1);
  assert.ok(j.signal.aborted);
});

test('branch-local recovery after reload or disconnect is explicit, read-only, and never duplicates the result', async t => {
  for (const reason of ['reload', 'disconnect']) {
    const h = await setup(t);
    await h.start();
    h.emit('working');
    if (reason === 'reload') h.manager.reset();
    else h.lost();
    const recover = (location = info) => h.manager.recover(h.ctx, h.id, location, async () => true);
    await recover({ ...info, instance_id: 'new-server' });
    assert.equal(h.messages.length, 0);
    h.ctx.ui.confirm = async () => false;
    await recover();
    assert.equal(h.messages.length, 0);
    h.ctx.ui.confirm = async () => true;
    await recover();
    assert.equal(h.messages.length, 1);
    assert.ok(h.messages[0].message.content.endsWith(answer));
    await recover();
    await h.action('finish');
    assert.equal(h.messages.length, 1);
    assert.equal(h.closes.length, 0);
    assert.equal(h.splits.length, 1);
  }
});

test('session event reader waits for subscription, filters sessions, and cancels on a corrupt stream', async () => {
  const stdout = new PassThrough();
  let killed = 0, lost = 0;
  const received = [];
  const launch = (bin, args) => {
    assert.equal(bin, 'rex');
    assert.deepEqual(args, ['--autostart=false', '-S', info.endpoint, 'events', '-s', info.session_id, '--json']);
    return Object.assign(new EventEmitter(), { stdout, kill() { killed++; } });
  };
  const controller = new AbortController();
  const ready = subscribe(info, controller.signal, event => received.push(event), () => lost++, launch);
  const line = (session_id, type) => JSON.stringify({
    type: 'session_event', payload: { session_id, event: { type, payload: { block_id: block } } },
  }) + '\n';
  const hello = line(info.session_id, 'client_connected');
  stdout.write(hello.slice(0, 20));
  stdout.write(hello.slice(20) + line('another', 'block_event') + line(info.session_id, 'block_event'));
  await ready;
  assert.equal(received.length, 1);
  stdout.write('{invalid}\n');
  controller.abort();
  assert.equal(lost, 1);
  assert.equal(killed, 1);
});

test('cancel when the approved patch changes or the parent reloads before submission', async t => {
  const changed = await setup(t);
  changed.ctx.ui.confirm = async () => { changed.patch += 'drift'; return true; };
  await changed.start();
  assert.equal(changed.splits.length, 0);
  assert.ok(changed.signal.aborted);
  const reset = await setup(t);
  reset.ctx.ui.confirm = async () => { reset.manager.reset(); return true; };
  await reset.start();
  assert.equal(reset.splits.length, 0);
});

test('a follow-up, branch change or unrelated process cannot close a delivered worker', async t => {
  for (const cause of ['branch', 'follow-up', 'process']) {
    const h = await setup(t);
    h.fast = true;
    await h.start();
    await h.wait(/finish/);
    if (cause === 'branch') h.manager.reset();
    if (cause === 'follow-up') h.emit('working');
    if (cause === 'process') h.receive({ type: 'block_event',
      payload: { block_id: block, name: 'process_changed', payload: { foreground: { pid: 100 } } } });
    await h.action('finish');
    assert.equal(h.closes.length, 0);
    assert.ok(h.signal.aborted);
  }
});

test('Hax submits once only after validating idle, never puts the patch in the split or retries uncertain input', async t => {
  const h = await setup(t, 'hax');
  h.lostInput = true;
  await h.start('--staged');
  h.emit('idle');
  await h.wait(/submission unconfirmed/);
  h.emit('idle');
  assert.equal(h.sent.length, 1);
  assert.ok(h.sent[0].includes(h.patch));
  assert.doesNotMatch(JSON.stringify(h.splits), /private change/);
  assert.deepEqual(h.splits[0].layout.block.options.command,
    ['/fixture/hax', '--raw', '--provider=openai-compatible', '--model=fixture']);
  assert.equal(h.messages.length + h.closes.length, 0);
});

test('Hax never pastes into a changed, owned, focused or handed-off pane', async t => {
  for (const risk of ['path', 'pid', 'owner', 'focus', 'status', 'handoff', 'working']) {
    const h = await setup(t, 'hax');
    if (risk === 'path') h.path = '/bin/sh';
    if (risk === 'pid') h.pid++;
    if (risk === 'owner') h.size.owner = 'client';
    if (risk === 'focus') h.focus = block;
    if (risk === 'status') h.status.state = 'done';
    await h.start();
    if (risk === 'handoff') await h.action('handoff');
    if (risk === 'working') h.emit('working');
    await h.wait(/submission unconfirmed|handed off|unexpected input/);
    assert.equal(h.sent.length + h.closes.length + h.messages.length, 0, risk);
  }
});

test('cancelling after the split vetoes pending evidence; missing Hax transcript vetoes Escape', async t => {
  const h = await setup(t, 'hax');
  const abort = new AbortController();
  h.ctx.isIdle = () => false;
  await h.start('--staged', { signal: abort.signal });
  abort.abort();
  await h.wait(/submission cancelled/);
  assert.deepEqual(h.sent, []);
  assert.equal(h.splits.length, 1);
  const next = await h.start('--staged', {});
  for (let i = 0; i < 100 && !h.sent.length; i++) await delay(5);
  assert.equal(h.sent.length, 1);
  h.status.state = 'working';
  h.emit('working');
  assert.match((await h.manager.interrupt(h.ctx, next.id)).error, /Cannot verify/);
  assert.deepEqual(h.keys, []);
});

test('Hax requires a named model before preparing the patch or launching', async t => {
  const h = await setup(t, 'hax');
  delete process.env.HAX_MODEL;
  await h.start();
  assert.match(h.notices.at(-1), /HAX_MODEL/);
  assert.equal(h.splits.length + h.sent.length, 0);
});

test('review limit counts monitored panes, rejects invalid settings and frees capacity on handoff', async t => {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  for (const value of ['', '0', '9', '1.5', '3x']) {
    process.env.PI_REX_MAX_WORKERS = value;
    const h = await setup(t);
    h.ctx.ui.confirm = () => assert.fail('Unexpected confirmation');
    assert.match((await h.start()).error, /PI_REX_MAX_WORKERS/);
  }
  for (const limit of [1, 3, 8]) {
    if (limit === 3) delete process.env.PI_REX_MAX_WORKERS;
    else process.env.PI_REX_MAX_WORKERS = String(limit);
    const h = await setup(t);
    let dialogs = 0;
    h.ctx.ui.confirm = async () => { dialogs++; return true; };
    const results = await Promise.all(Array.from({ length: limit + 1 }, () => h.start()));
    assert.equal(dialogs, limit);
    assert.match(results.at(-1).error, /limit/);
    assert.equal(h.splits.length, limit);
    await h.action('handoff');
    await h.start();
    assert.equal(h.splits.length, limit + 1);
    assert.equal(h.splits[0].layout.block.options.env.PI_REX_WORKER, '1');
  }
});

test('queued consent never overlaps and cancellation or reload cannot launch stale requests', async t => {
  for (const reload of [true, false]) {
    const h = await setup(t);
    const abort = new AbortController();
    const opened = Promise.withResolvers();
    let dialogs = 0;
    h.ctx.ui.confirm = async (_title, _body, { signal }) => {
      dialogs++;
      if (dialogs > 1) return true;
      opened.resolve();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      return true; // stale confirmation
    };
    const first = h.start('--staged', { signal: abort.signal });
    const queued = h.start();
    await opened.promise;
    if (reload) h.manager.reset();
    else abort.abort();
    await Promise.all([first, queued]);
    assert.equal(dialogs, reload ? 1 : 2);
    assert.equal(h.splits.length, reload ? 0 : 1);
    if (reload) assert.ok((await h.start()).monitored);
  }
});

test('status waits are cancellable and do not transfer ownership after reset or handoff', async t => {
  const h = await setup(t);
  const { id } = await h.start();
  const status = (ms, signal) => h.manager.status(h.ctx, id, ms, signal);
  assert.deepEqual(await status(1), { id, state: 'starting', monitored: true });
  for (const ms of [-1, 0.5, 60001]) await assert.rejects(status(ms), /wait_ms/);
  const abort = new AbortController();
  const waiting = status(5000, abort.signal);
  abort.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(h.signal.aborted, false);
  const pending = status(5000);
  await h.action('handoff');
  assert.deepEqual(await pending, { id, state: 'handed off', monitored: false });
  await h.start();
  const other = h.manager.status(h.ctx, h.id, 5000);
  h.manager.reset();
  await assert.rejects(other, /branch/);
  assert.deepEqual(await h.manager.status(h.ctx, h.id, 0), { id: h.id, state: 'starting', monitored: false });
});

test('Codemode preview must match the final answer exactly, never implies a receipt', async t => {
  for (const change of [false, true]) {
    const h = await setup(t);
    h.ctx.isIdle = () => false;
    const { id } = await h.start('--staged', {});
    const result = h.manager.status(h.ctx, id, 5000);
    h.emit('working'); h.emit('done');
    assert.ok((await result).review.endsWith(answer));
    assert.equal(h.messages.length, 0);
    if (change) {
      await writeFile(h.file, h.data.replace('Finding', 'Changed'));
      await assert.rejects(h.manager.status(h.ctx, id, 0), /changed/);
    }
    h.ctx.isIdle = () => true;
    await h.manager.settled();
    await h.manager.settled();
    assert.equal(h.messages.length, change ? 0 : 1);
    assert.equal(h.closes.length, 0);
    if (change) assert.equal(h.signal.aborted, true);
    else assert.ok((await h.manager.status(h.ctx, id, 0)).review.endsWith(answer));
  }
});

test('interrupt requires fresh ownership and an unchanged running turn; lost replies never retry', async t => {
  for (const cause of ['cancel', 'handoff', 'owner', 'pid', 'focus', 'state', 'time', 'revision', 'reset', 'lost', 'ok']) {
    const h = await setup(t);
    await h.start();
    h.status = { ...status, state: 'working' };
    h.emit('working');
    h.ctx.ui.confirm = async () => {
      if (cause === 'handoff') await h.action('handoff');
      if (cause === 'owner') h.size.owner = 'client';
      if (cause === 'pid') h.pid++;
      if (cause === 'focus') h.focus = block;
      if (cause === 'state') h.status.state = 'done';
      if (cause === 'time') { h.status.updated_at = 'later'; h.emit('working'); }
      if (cause === 'revision') h.patch += '+drift';
      if (cause === 'reset') h.manager.reset();
      if (cause === 'lost') h.lostKey = true;
      return cause !== 'cancel';
    };
    const stop = () => h.manager.interrupt(h.ctx, h.id);
    const result = await stop();
    if (cause === 'ok' || cause === 'lost') {
      if (cause === 'lost') assert.match(result.error, /unconfirmed/);
      else assert.equal(result.state, 'interrupt requested');
      await stop();
      h.emit('done');
      assert.deepEqual(h.keys, [['--autostart=false', '-S', info.endpoint, 'send-key', '-s', info.session_id,
        '-w', info.window_id, '-b', block, 'escape']]);
      assert.equal(h.signal.aborted, true);
    } else {
      assert.ok(result.error, cause);
      assert.deepEqual(h.keys, [], cause);
    }
    assert.equal(h.messages.length + h.closes.length, 0);
  }
});

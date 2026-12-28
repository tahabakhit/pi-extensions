import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import rex from '../src/index.js';
import { parseReview } from '../src/review.js';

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
    registerCommand: (name, command) => { handlers[name] = command; },
    getSessionName: () => 'My session',
    on: (name, handler) => { handlers[name] = handler; },
    exec: async (...args) => {
      calls.push(args);
      return { code: 0, stdout: '  pane context\n' };
    },
  };
  rex(pi);
  return {
    pi, calls, warnings, ctx, handlers,
    command: (args = '') => handlers.rex.handler(args, ctx),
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

const id = '00000000-0000-0000-0000-000000000001';
const browser = 'com.superlogical.fs.browser';
const viewer = 'com.superlogical.viewer.file';
const location = { rex_version: '1.0.1', block_id: 'block:' + id, window_id: 'window:' + id, session_id: 'session:' + id };

function connected(t) {
  const hook = setup(t);
  process.env.REX_BLOCK = location.block_id;
  const replies = {
    whoami: location,
    types: { creators: [{ flavors: [{ flavor: browser }, { flavor: viewer }] }] },
    program_status: { records: [{ app: 'pi', state: 'working', message: 'private' }] },
    program_resume_records: { records: [{ program: 'pi', chosen: true, trusted: true, command: ['private'] }] },
  };
  hook.pi.exec = async (_, args) => {
    hook.calls.push(args);
    if (args[0] === '__internal') return { code: 0, stdout: 'REX_BLOCK=' + location.block_id };
    assert.equal(args[0], '--autostart=false');
    const [cmd, sub] = args.slice(args[1] === '-S' ? 3 : 1);
    let key = cmd;
    if (cmd === 'block') key = sub === 'types' ? 'types' : args.at(-1);
    if (cmd === 'api') key = sub === 'describe' ? 'describe' : args.at(-2);
    const data = replies[key];
    return { code: 0, stdout: typeof data === 'string' ? data : JSON.stringify(data) ?? '' };
  };
  return { ...hook, replies };
}

test('doctor reads only this pane and omits messages and resume commands', async t => {
  const hook = connected(t);
  await hook.start();
  await hook.command();
  const [[message, level]] = hook.warnings;
  assert.equal(level, 'info');
  assert.match(message, /Pi status: working\nPi resume: trusted, selected/);
  assert.doesNotMatch(message, /private/);
  assert.match(message, /Native blocks: browser yes, viewer yes/);
  const reads = hook.calls.filter(args => args[2] === 'call');
  assert.equal(reads.length, 2);
  for (const args of reads) assert.deepEqual(args.slice(1, 5), ['block', 'call', '-b', location.block_id]);
});

test('doctor distinguishes unavailable, missing and untrusted records', async t => {
  const hook = connected(t);
  hook.replies.program_status = '{';
  hook.replies.program_resume_records = { records: [{ program: 'pi', trusted: false, untrusted_reason: 'wrapped' }] };
  await hook.command('doctor');
  assert.match(hook.warnings.pop()[0], /status: unavailable\nPi resume: untrusted \(wrapped\), not selected/);
  hook.replies.program_resume_records = { records: [] };
  await hook.command();
  assert.match(hook.warnings.pop()[0], /no Pi record/);
  hook.replies.whoami = { ...location, block_id: 'other' };
  const before = hook.calls.length;
  await hook.command();
  assert.equal(hook.calls.length, before + 1);
  assert.match(hook.warnings.pop()[0], /Cannot verify/);
});

test('refresh replaces stale context without a reload', async t => {
  const hook = connected(t);
  await hook.command('refresh');
  assert.match(hook.prompt().rex, /REX_BLOCK/);
  hook.pi.exec = async () => ({ code: 1 });
  await hook.command('refresh');
  assert.equal(hook.prompt().rex, undefined);
});

test('tab requires confirmation, rechecks moves and never targets the focused window', async t => {
  const hook = connected(t);
  await hook.start();
  hook.ctx.ui.confirm = async () => false;
  await hook.command('tab cancelled');
  hook.ctx.ui.confirm = async () => {
    hook.replies.whoami = { ...location, window_id: 'window:' + id.replace(/1$/, '2') };
    return true;
  };
  await hook.command('tab moved');
  assert.equal(hook.calls.some(args => args.includes('rename')), false);
  hook.ctx.ui.confirm = async () => true;
  for (const [input, label] of [['tab', 'My session'], ['tab --help two words', '--help two words']]) {
    await hook.command(input);
    assert.deepEqual(hook.calls.at(-1), ['--autostart=false', 'window', 'rename', '-s', location.session_id, '--', hook.replies.whoami.window_id, label]);
  }
});

test('no rename with ambiguous context, invalid label or outside Rex', async t => {
  const hook = connected(t);
  await hook.command('tab name');
  assert.match(hook.warnings.pop()[0], /does not confirm/);
  await hook.start();
  await hook.command('tab bad\nlabel');
  assert.match(hook.warnings.pop()[0], /single-line/);
  delete process.env.REX_BLOCK;
  const before = hook.calls.length;
  await hook.command('tab name');
  assert.equal(hook.calls.length, before);
});

const other = 'block:' + id.replace(/1$/, '2');

test('task launch needs trust and confirmation; JSON exit is authoritative', async t => {
  const h = connected(t);
  await h.start();
  await h.command('run exit 7');
  assert.match(h.warnings.pop()[0], /trusted/);
  h.ctx.isProjectTrusted = () => true;
  h.ctx.ui.confirm = async () => false;
  await h.command('run exit 7');
  assert.ok(!h.calls.some(args => args.includes('split')));
  h.ctx.ui.confirm = async () => true;
  h.replies.split = { block_ids: [other] };
  const exec = h.pi.exec;
  h.pi.exec = async (bin, args, opts) => args[1] === 'wait'
    ? { code: 7, stdout: '{"exit_code":7}' } : exec(bin, args, opts);
  await h.command('run exit 7');
  await h.command('tasks');
  assert.deepEqual(h.calls.at(-1).slice(-4), ['--', '/bin/sh', '-c', 'exit 7']);
  assert.match(h.warnings.at(-1)[0], /Pi task 1 · exit 7/);
});

test('shutdown cancels monitoring without closing the terminal', async t => {
  const h = connected(t);
  await h.start();
  h.ctx.isProjectTrusted = () => true;
  h.ctx.ui.confirm = async () => true;
  h.replies.split = { block_ids: [other] };
  const exec = h.pi.exec;
  let signal;
  h.pi.exec = async (bin, args, opts) => {
    if (args[1] !== 'wait') return exec(bin, args, opts);
    signal = opts.signal;
    return new Promise(resolve => signal.addEventListener('abort', () => resolve({ killed: true })));
  };
  await h.command('run sleep 10');
  h.handlers.session_shutdown();
  assert.ok(signal.aborted);
  assert.ok(!h.calls.some(args => args.includes('close')));
});

test('pane picker filters detached blocks, reads selected ports and pins focus', async t => {
  const h = connected(t);
  await h.start();
  const pane = { placement: 'placed', flavor: 'com.superlogical.terminal.shell', label: 'Dev',
    block_id: other, window_id: location.window_id };
  h.replies['--json'] = { blocks: [pane, { ...pane, placement: 'detached' }] };
  h.ctx.ui.select = async (_, choices) => {
    assert.equal(choices.length, 1);
    return choices[0];
  };
  h.replies.ports = { status: 'partial', ports: [
    { address: '::1', protocol: 'tcp', port: 8080 }, { address: 'bad', protocol: 'tcp', port: 80 },
  ] };
  await h.command('ports pick');
  assert.deepEqual(h.calls.at(-1).slice(-3), ['-b', other, 'ports']);
  assert.deepEqual(h.warnings.pop(), ['TCP listeners (partial)\n[::1]:8080', 'warning']);
  await h.command('panes');
  assert.deepEqual(h.calls.at(-1).slice(2), ['focus', '-s', location.session_id, '-w', location.window_id, other]);
});

test('dev layout splits from new pane and reports partial failure without retry', async t => {
  const h = connected(t);
  await h.start();
  h.ctx.isProjectTrusted = () => true;
  h.ctx.ui.confirm = async () => true;
  h.replies.split = { block_ids: [other] };
  await h.command('workspace dev');
  const splits = h.calls.filter(args => args.includes('split'));
  assert.equal(splits.length, 2);
  assert.ok(splits[1].includes(other) && splits[1].includes('--split=below'));
  assert.ok(splits.every(args => args.includes('--focus=false')));
  assert.match(h.warnings.pop()[0], /incomplete.*Server/);
});

test('review is namespaced, local by default and sends only prompt data', async t => {
  const h = setup(t);
  const messages = [];
  h.pi.sendUserMessage = message => messages.push(message);
  h.ctx.isIdle = () => true;
  assert.deepEqual(h.handlers.rex.getArgumentCompletions('rev'), [{ value: 'review', label: 'review' }]);
  await h.command('review');
  await h.command('review --staged $(false) /rex run hello');
  assert.match(messages[0], /Scope and focus: "working changes"/);
  assert.match(messages[1], /"--staged \$\(false\) \/rex run hello"/);
  assert.ok(messages.every(m => m.includes('Do not delegate.') && !m.includes('code-review skill')));
  h.ctx.isIdle = () => false;
  await h.command('review');
  assert.match(h.warnings.pop()[0], /busy/);
  h.ctx.isIdle = () => true;
  await h.command('review claude --staged');
  assert.match(h.warnings.pop()[0], /Not running inside Rex/);
  assert.equal(messages.length, 2);
  assert.deepEqual(h.calls, []);
});

test('Codex and FreeHand isolation failures never delegate by prompt or start a different reviewer', async t => {
  const h = connected(t);
  h.ctx.isIdle = h.ctx.isProjectTrusted = () => true;
  h.ctx.ui.confirm = () => assert.fail('Unverified reviewer requested confirmation');
  h.pi.sendUserMessage = () => assert.fail('Unverified reviewer reached the parent model');
  for (const cmd of ['review codex', 'review adversarial codex --staged', 'review freehand', 'review adversarial freehand']) {
    await h.command(cmd);
    assert.match(h.warnings.pop()[0], /(Codex|FreeHand) review unavailable.*Nothing launched/);
  }
  assert.deepEqual(h.calls, []);
});

test('independent review verifies trust, consent and location before asking Pi', async t => {
  const h = connected(t);
  await h.start();
  const messages = [];
  h.pi.sendUserMessage = message => messages.push(message);
  h.ctx.isIdle = () => true;
  await h.command('review claude');
  assert.match(h.warnings.pop()[0], /trusted/);
  h.ctx.isProjectTrusted = () => true;
  await h.command('review codex --staged\nextra');
  assert.match(h.warnings.pop()[0], /single-line/);
  h.ctx.ui.confirm = async () => false;
  await h.command('review jcode');
  h.ctx.ui.confirm = async () => {
    h.replies.whoami = { ...location, window_id: 'window:' + id.replace(/1$/, '2') };
    return true;
  };
  await h.command('review claude');
  assert.match(h.warnings.pop()[0], /location changed/);
  h.ctx.ui.confirm = async () => { h.ctx.isIdle = () => false; return true; };
  await h.command('review claude');
  assert.match(h.warnings.pop()[0], /busy/);
  assert.deepEqual(messages, []);
  h.ctx.isIdle = () => true;
  h.ctx.ui.confirm = async () => true;
  await h.command('review claude rex --staged');
  await h.command('review jcode');
  assert.match(messages[0], /Scope and focus: "--staged"[\s\S]*Claude Code in a new Rex pane/);
  assert.match(messages[1], /Scope and focus: "working changes"[\s\S]*jcode in a new Rex pane/);
  assert.equal(messages.length, 2);
  assert.ok(h.calls.every(args => args[0] === '__internal' || args[1] === 'whoami'));
});

test('adversarial review defaults to Opus and requests a clean interactive worker until handoff', async t => {
  const h = connected(t);
  await h.start();
  h.ctx.isIdle = h.ctx.isProjectTrusted = () => true;
  const requests = [];
  h.ctx.ui.confirm = async title => { requests.push(title); return true; };
  const messages = [];
  h.pi.sendUserMessage = message => messages.push(message);
  await h.command('review adversarial --staged');
  assert.equal(parseReview('adversarial --staged').reviewer, 'Claude Code (Opus)');
  assert.match(h.warnings.at(-1)[0], /native Pi TUI/);
  assert.deepEqual(messages, []);
  await h.command('review adversarial jcode');
  assert.match(messages[0], /jcode in a new Rex pane[\s\S]*counterexamples/);
  assert.doesNotMatch(messages[0], /Opus|--safe-mode/);
  assert.match(messages[0], /fresh interactive session/);
  assert.match(messages[0], /Leave the\s+pane open for the user/);
  assert.match(messages[0], /user takes over/);
  await h.command('review hax --staged');
  assert.match(h.warnings.at(-1)[0], /native Pi TUI/);
  assert.equal(messages.length, 1);
  await h.command('review adversarial opencode');
  assert.match(h.warnings.at(-1)[0], /native Pi TUI/);
  assert.equal(messages.length, 1);
  for (const [name, label] of [['dsh', 'DeepSeek Harness'], ['jcode', 'jcode']]) {
    await h.command(`review ${name} --staged`);
    assert.ok(requests.at(-1).includes(label));
    assert.ok(messages.at(-1).includes(`from ${label} in a new Rex pane`));
    assert.match(messages.at(-1), /Scope and focus: "--staged"/);
  }
});

test('only on-demand block discovery gets a larger buffer and schemas stay private', async t => {
  const h = connected(t);
  const exec = h.pi.exec;
  let probes = 0;
  h.pi.exec = async (bin, args, options) => {
    if (args[2] === 'types') {
      probes++;
      assert.equal(options.maxBuffer, 1024 * 1024);
      assert.deepEqual(args, ['--autostart=false', 'block', 'types', '--json']);
    } else assert.equal(options.maxBuffer, 65536);
    return exec(bin, args, options);
  };
  await h.start();
  assert.equal(probes, 0);
  h.replies.types.creators[0].flavors = [{ flavor: viewer, description: 'private'.repeat(40000) }];
  await h.command('doctor');
  assert.equal(probes, 1);
  assert.match(h.warnings[0][0], /browser no, viewer yes/);
  assert.doesNotMatch(h.warnings[0][0] + h.prompt().rex, /private/);
});

test('doctor never mistakes failed discovery for an unsupported block', async t => {
  const h = connected(t);
  await h.start();
  const exec = h.pi.exec;
  for (const [result, reason] of [
    [{ code: 1, killed: true, truncated: true, stdout: '{"creators":[]}' }, 'truncated'],
    [{ code: 1 }, 'unavailable'], [{ code: 0, stdout: '{' }, 'malformed'],
    [{ code: 0, stdout: '{"creators":[{"flavors":[null]}]}' }, 'malformed'],
  ]) {
    h.pi.exec = (bin, args, opts) => args[2] === 'types' ? result : exec(bin, args, opts);
    await h.command();
    const [message, level] = h.warnings.pop();
    assert.equal(level, 'warning');
    assert.ok(message.endsWith('Native blocks: ' + reason));
  }
});

const local = { ...location, host_id: 'local', instance_id: 'server', endpoint: 'unix:///test.sock' };
const third = 'block:' + id.replace(/1$/, '3');

async function project(t) {
  const h = connected(t);
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'pi-rex-')));
  t.after(() => rm(temp, { recursive: true, force: true }));
  h.ctx.cwd = join(temp, 'project');
  await mkdir(h.ctx.cwd);
  h.ctx.isProjectTrusted = () => true;
  h.replies.whoami = local;
  h.replies.describe = { name: 'session.new_split', input_schema: {
    properties: { anchor_id: {}, focus: {}, layout: {}, idempotency_key: {} },
  } };
  h.replies['session.new_split'] = { anchor_id: local.block_id, block_ids: [other] };
  h.splits = () => h.calls.filter(args => args.includes('session.new_split') && args.includes('call'));
  await h.start();
  return h;
}

test('files and view pin a local target and pass literal paths without using the shell', async t => {
  const h = await project(t);
  const name = 'a b; $(false) "file".md';
  await writeFile(join(h.ctx.cwd, name), 'text');
  await h.command('files');
  await h.command('view ' + name);
  const calls = h.splits();
  assert.equal(calls.length, 2);
  const [files, view] = calls.map(args => {
    assert.deepEqual(args.slice(0, -1), ['--autostart=false', '-S', local.endpoint, 'api', 'call',
      '-s', local.session_id, 'session.new_split']);
    const req = JSON.parse(args.at(-1));
    assert.equal(req.session_id, local.session_id);
    assert.equal(req.anchor_id, local.block_id);
    assert.equal(req.window_id, undefined);
    assert.equal(req.focus, false);
    assert.ok(req.idempotency_key);
    return req;
  });
  assert.notEqual(files.idempotency_key, view.idempotency_key);
  assert.deepEqual(files.layout.block, { flavor: browser, label: 'Files', options: { working_dir: h.ctx.cwd } });
  assert.deepEqual(view.layout.block, { flavor: viewer, label: 'Viewer', options: { path: join(h.ctx.cwd, name) } });
  assert.equal(h.calls.some(args => args.includes('selected')), false);
});

test('external symlinks need confirmation and a stable server after the dialog', async t => {
  const h = await project(t);
  const outside = join(h.ctx.cwd, '..', 'project-other');
  await mkdir(outside);
  await symlink(outside, join(h.ctx.cwd, 'linked'));
  const seen = [];
  h.ctx.ui.confirm = async (_, target) => { seen.push(target); return false; };
  await h.command('files linked');
  assert.deepEqual(seen, [outside]);
  h.ctx.ui.confirm = async () => {
    h.replies.whoami = { ...local, instance_id: 'changed' };
    return true;
  };
  await h.command('view linked');
  assert.equal(h.splits().length, 0);
  assert.match(h.warnings.at(-1)[0], /location changed/);
  h.ctx.ui.confirm = async () => true;
  await h.command('files linked');
  assert.equal(JSON.parse(h.splits()[0].at(-1)).layout.block.options.working_dir, outside);
});

test('untrusted, unsupported, remote and invalid file requests never launch a block', async t => {
  const h = await project(t);
  h.ctx.isProjectTrusted = () => false;
  await h.command('files');
  assert.match(h.warnings.pop()[0], /trusted/);
  h.ctx.isProjectTrusted = () => true;
  h.replies.whoami = { ...local, endpoint: 'ssh://remote' };
  await h.command('view .');
  assert.match(h.warnings.pop()[0], /local Rex/);
  h.replies.whoami = local;
  await h.command('view');
  assert.match(h.warnings.pop()[0], /Usage/);
  await h.command('view missing');
  assert.match(h.warnings.pop()[0], /Cannot resolve/);
  await writeFile(join(h.ctx.cwd, 'file'), 'text');
  await h.command('files file');
  assert.match(h.warnings.pop()[0], /directory/);
  h.replies.types = { creators: [] };
  await h.command('files');
  assert.match(h.warnings.pop()[0], /does not offer/);
  h.replies.types = '{';
  await h.command('view file');
  assert.match(h.warnings.pop()[0], /malformed/);
  assert.equal(h.splits().length, 0);
});

test('panes includes visible blocks, ports only shells, and selection only a verified local browser', async t => {
  const h = await project(t);
  const pane = { placement: 'placed', window_id: local.window_id, block_id: other, host_id: local.host_id, flavor: browser };
  h.replies['--json'] = { blocks: [
    pane, { ...pane, flavor: viewer, block_id: third },
    { ...pane, flavor: 'com.superlogical.terminal.shell', block_id: local.block_id },
    { ...pane, flavor: 'com.superlogical.fs.fs' }, { ...pane, placement: 'detached' },
    { ...pane, availability: { state: 'unavailable' } },
  ] };
  const menus = [];
  h.ctx.ui.select = async (_, choices) => { menus.push(choices); return choices[0]; };
  await h.command('panes');
  assert.equal(menus.at(-1).length, 3);
  assert.equal(h.calls.at(-1).at(-1), other);
  await h.command('ports pick');
  assert.equal(menus.at(-1).length, 1);
  assert.deepEqual(h.calls.at(-1).slice(-2), [local.block_id, 'ports']);
  h.replies['session.describe_block'] = { block: pane, api: { methods: { selected: {} } } };
  // API 75 returned 66,050 bytes for this browser's full method schema.
  h.replies['session.describe_block'].api.description = 'x'.repeat(66050);
  const exec = h.pi.exec;
  h.pi.exec = async (bin, args, opts) => {
    const reply = await exec(bin, args, opts);
    return reply.stdout.length > opts.maxBuffer ? { code: 1, truncated: true } : reply;
  };
  h.replies.selected = { items: [{ kind: 'directory', path: h.ctx.cwd }] };
  await h.command('view --selected');
  assert.equal(menus.at(-1).length, 1);
  const read = h.calls.find(args => args.at(-1) === 'selected');
  assert.deepEqual(read.slice(-5), ['-w', local.window_id, '-b', other, 'selected']);
  assert.equal(JSON.parse(h.splits()[0].at(-1)).layout.block.options.path, h.ctx.cwd);
});

test('missing or ambiguous selection and mismatched hosts fail closed', async t => {
  const h = await project(t);
  const pane = { placement: 'placed', window_id: local.window_id, block_id: other, host_id: local.host_id, flavor: browser };
  h.replies['--json'] = { blocks: [pane] };
  h.ctx.ui.select = async (_, choices) => choices[0];
  h.replies['session.describe_block'] = { block: pane, api: { methods: { selected: {} } } };
  const item = { kind: 'directory', path: h.ctx.cwd };
  for (const items of [[], [item, item], [{ ...item, path: '.' }]]) {
    h.replies.selected = { items };
    await h.command('view --selected');
    assert.match(h.warnings.pop()[0], /Select one/);
  }
  h.replies['session.describe_block'].block = { ...pane, host_id: 'other' };
  await h.command('view --selected');
  assert.match(h.warnings.pop()[0], /Cannot verify/);
  assert.equal(h.calls.filter(args => args.at(-1) === 'selected').length, 3);
  assert.equal(h.splits().length, 0);
});

test('explore creates an unfocused nested browser and empty viewer in one request', async t => {
  const h = await project(t);
  h.replies['session.new_split'].block_ids = [other, third];
  h.ctx.ui.select = async (_, choices) => choices.find(name => name === 'explore');
  h.ctx.ui.confirm = async () => true;
  await h.command('workspace');
  assert.equal(h.splits().length, 1);
  const request = JSON.parse(h.splits()[0].at(-1));
  assert.equal(request.focus, false);
  assert.equal(request.anchor_id, local.block_id);
  assert.equal(request.window_id, undefined);
  assert.equal(request.layout.split.direction, 'horizontal');
  assert.deepEqual(request.layout.split.before.block, { label: 'Files', flavor: browser, options: { working_dir: h.ctx.cwd } });
  assert.deepEqual(request.layout.split.after.block, { label: 'Viewer', flavor: viewer, options: {} });
  assert.deepEqual(h.warnings.pop(), ['Opened: Files, Viewer', 'info']);
});

test('explore stops before mutation if unsupported, cancelled or moved', async t => {
  const h = await project(t);
  const desc = h.replies.describe;
  h.replies.describe = {};
  await h.command('workspace explore');
  assert.match(h.warnings.pop()[0], /atomic split/);
  h.replies.describe = desc;
  h.ctx.ui.confirm = async () => false;
  await h.command('workspace explore');
  h.ctx.ui.confirm = async () => {
    h.replies.whoami = { ...local, window_id: 'window:' + id.replace(/1$/, '4') };
    return true;
  };
  await h.command('workspace explore');
  assert.match(h.warnings.pop()[0], /location changed/);
  assert.equal(h.splits().length, 0);
  assert.ok(!h.calls.some(args => args.includes('split')));
});

test('failed, partial, duplicate or misdirected replies never trigger fallback creation', async t => {
  const h = await project(t);
  h.ctx.ui.confirm = async () => true;
  const ok = { anchor_id: local.block_id, block_ids: [other, third] };
  for (const reply of [undefined, '{', { ...ok, block_ids: [other] }, { ...ok, block_ids: [other, other] },
    { ...ok, block_ids: [other, local.block_id] }, { ...ok, anchor_id: other }]) {
    h.replies['session.new_split'] = reply;
    const before = h.splits().length;
    await h.command('workspace dev');
    assert.match(h.warnings.pop()[0], /unconfirmed/);
    assert.equal(h.splits().length, before + 1);
    assert.ok(!h.calls.some(args => args.includes('split') || args.includes('close')));
  }
});

test('atomic shell layouts retain their labels, directories and directions', async t => {
  const h = await project(t);
  h.ctx.ui.confirm = async () => true;
  h.replies['session.new_split'].block_ids = [other, third];
  await h.command('workspace dev');
  const dev = JSON.parse(h.splits()[0].at(-1));
  assert.equal(dev.direction, 'horizontal');
  assert.equal(dev.layout.split.direction, 'vertical');
  assert.equal(dev.layout.split.before.block.label, 'Server');
  assert.equal(dev.layout.split.after.block.label, 'Tests');
  assert.deepEqual(dev.layout.split.after.block.options, { cwd: h.ctx.cwd });
  h.replies['session.new_split'].block_ids = [other];
  await h.command('workspace logs');
  const logs = JSON.parse(h.splits()[1].at(-1));
  assert.equal(logs.direction, 'vertical');
  assert.equal(logs.layout.block.label, 'Logs');
  h.replies.describe = undefined;
  h.replies.split = { block_ids: [other] };
  await h.command('workspace review');
  assert.equal(h.splits().length, 2);
  assert.ok(h.calls.at(-1).includes('split'));
  assert.match(h.warnings.pop()[0], /Opened shell panes: Review/);
});

test('Pi review never falls back to a model prompt on unsupported hosts or scopes', async t => {
  const h = await project(t);
  h.ctx.isIdle = () => true;
  const messages = [];
  h.pi.sendUserMessage = text => messages.push(text);
  await h.command('review pi --staged');
  assert.match(h.warnings.pop()[0], /native Pi TUI/);
  await h.command('review pi other-branch');
  assert.match(h.warnings.pop()[0], /working changes or --staged/);
  assert.deepEqual(messages, []);
  assert.equal(h.splits().length, 0);
  await h.command('tasks');
  assert.match(h.warnings.pop()[0], /No tasks/);
});

test('only a parent Rex pane registers the three tools; direct and stale scripts are blocked', async t => {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  const handlers = {}, tools = {};
  const pi = {
    on: (name, fn) => { handlers[name] = fn; },
    registerTool: tool => { tools[tool.name] = tool; },
    registerCommand: () => {},
  };
  delete process.env.PI_REX_WORKER;
  delete process.env.REX_BLOCK;
  rex(pi);
  process.env.REX_BLOCK = 'not-a-block';
  rex(pi);
  process.env.REX_BLOCK = 'block:00000000-0000-0000-0000-000000000001';
  process.env.PI_REX_WORKER = '1';
  rex(pi);
  assert.deepEqual(tools, {});
  delete process.env.PI_REX_WORKER;
  rex(pi);
  assert.deepEqual(Object.keys(tools), ['rex_spawn', 'rex_status', 'rex_stop']);
  const script = { toolName: 'codemode', toolCallId: 'script' };
  const invoke = parentToolCallId => handlers.tool_call({ toolName: 'rex_spawn', parentToolCallId });
  handlers.tool_execution_start(script);
  assert.ok(invoke().block);
  assert.ok(invoke('another').block);
  assert.equal(invoke('script'), undefined);
  handlers.session_tree();
  assert.ok(invoke('script').block);
  handlers.tool_execution_start(script);
  handlers.tool_execution_end(script);
  assert.ok(invoke('script').block);
  for (const tool of Object.values(tools)) {
    assert.equal(tool.exposure, 'codemode');
    assert.equal(tool.defaultActive, false);
    assert.equal(tool.parameters.additionalProperties, false);
    for (const [mode, trusted] of [['rpc', true], ['tui', false]]) {
      const ctx = { mode, hasUI: true, isProjectTrusted: () => trusted };
      await assert.rejects(tool.execute('nested', {}, undefined, undefined, ctx), /trusted parent/);
    }
  }
  const ctx = { mode: 'tui', hasUI: true, isProjectTrusted: () => true };
  for (const reviewer of ['codex', 'freehand', 'jcode', 'dsh', 'claude']) {
    const args = { reviewer, scope: 'working', adversarial: false };
    await assert.rejects(tools.rex_spawn.execute('nested', args, undefined, undefined, ctx), /Unsupported/);
  }
});

test('proposals require an idle trusted parent TUI before discovery or prompting', async t => {
  const h = connected(t);
  assert.deepEqual(h.handlers.rex.getArgumentCompletions('pro'), [{ value: 'propose', label: 'propose' }]);
  for (const [mode, idle, trusted, worker] of [
    ['rpc', true, true, ''], ['tui', false, true, ''], ['tui', true, false, ''], ['tui', true, true, '1'],
  ]) {
    Object.assign(h.ctx, { mode, isIdle: () => idle, isProjectTrusted: () => trusted });
    process.env.PI_REX_WORKER = worker;
    await h.command('propose src/a');
    assert.match(h.warnings.pop()[0], /idle, trusted parent/);
  }
  assert.deepEqual(h.calls, []);
});

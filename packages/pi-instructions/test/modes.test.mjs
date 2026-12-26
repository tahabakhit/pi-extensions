import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installModes } from '../src/modes.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-mode-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'modes'));
  const file = (name, body) => writeFileSync(join(dir, 'modes', name + '.md'), body);
  file('mentor', 'Guide');
  file('explain', 'Explain');
  const branch = [], events = {}, notes = [];
  let cmd, status;
  installModes({
    on(name, fn) { events[name] = fn; },
    registerCommand(name, spec) { assert.equal(name, 'mode'); cmd = spec; },
    appendEntry(customType, data) { branch.push({ type: 'custom', customType, data }); },
  }, dir);
  const ctx = {
    cwd: dir, isProjectTrusted: () => true,
    mode: 'tui', hasUI: true, sessionManager: { getBranch: () => branch },
    ui: { setStatus: (_, value) => { status = value; }, notify: (...args) => notes.push(args) },
  };
  return { branch, ctx, notes, file, cmd, status: () => status, run: name => cmd.handler(name, ctx),
    emit: (name, event = {}) => events[name](event, ctx),
    prompt() {
      const sections = { other: 'untouched' };
      events.before_agent_start({ systemPromptOptions: { sections } }, ctx);
      assert.equal(sections.other, 'untouched');
      return sections.snippets_mode;
    },
  };
}

test('selection, cancellation, replacement, repeated runs and off', async t => {
  const r = fixture(t);
  assert.equal(r.prompt(), undefined);
  assert.deepEqual(r.cmd.getArgumentCompletions('m'), [{ value: 'mentor', label: 'mentor' }]);
  r.ctx.ui.select = () => 'mentor';
  await r.run('');
  assert.equal(r.status(), '◇ mentor');
  assert.equal(r.prompt(), 'Guide');
  assert.equal(r.cmd.getArgumentCompletions('m')[0].label, '✓ mentor');
  r.ctx.ui.select = (_, choices) => {
    assert.deepEqual(choices, ['explain', 'explanatory', '✓ mentor', 'off']);
    return undefined;
  };
  await r.run('');
  assert.equal(r.prompt(), 'Guide');
  assert.equal(r.branch.length, 1);
  await r.run('explain');
  assert.equal(r.prompt(), 'Explain');
  assert.deepEqual(r.emit('before_agent_start', { systemPrompt: 'Existing' }), { systemPrompt: 'Existing\n\nExplain' });
  await r.run('off');
  assert.equal(r.prompt(), undefined);
  assert.equal(r.status(), undefined);
});

test('branch restoration follows selection, compaction, off and new session', async t => {
  const r = fixture(t);
  await r.run('mentor');
  r.branch.push({ type: 'compaction' });
  await r.run('off');
  r.emit('session_start', { reason: 'resume' });
  assert.equal(r.prompt(), undefined);
  r.branch.pop();
  r.emit('session_tree');
  assert.equal(r.prompt(), 'Guide');
  r.file('mentor', 'Updated');
  r.emit('session_start', { reason: 'reload' });
  assert.equal(r.prompt(), 'Updated');
  r.branch.length = 0;
  r.emit('session_start', { reason: 'new' });
  assert.equal(r.prompt(), undefined);
});

test('bad input preserves active mode; missing file on restore clears it', async t => {
  const r = fixture(t);
  r.ctx.mode = 'rpc';
  await r.run('mentor');
  r.file('blank', '  ');
  for (const input of ['../other', 'blank', 'missing']) await r.run(input);
  assert.equal(r.notes.filter(([, level]) => level === 'warning').length, 3);
  assert.equal(r.branch.length, 1);
  assert.equal(r.prompt(), 'Guide');
  r.branch[0].data.name = 'missing';
  r.emit('session_start');
  assert.equal(r.prompt(), undefined);
  assert.equal(r.status(), undefined);
});

test('explicit off cancels an unavailable mode even if its file returns', async t => {
  const r = fixture(t);
  await r.run('mentor');
  r.file('mentor', '');
  r.emit('session_start', { reason: 'reload' });
  assert.equal(r.prompt(), undefined);
  await r.run('off');
  r.file('mentor', 'Guide');
  r.emit('session_start', { reason: 'resume' });
  assert.equal(r.prompt(), undefined);
});

test('selecting the marked mode refreshes its text without another session entry', async t => {
  const r = fixture(t);
  await r.run('mentor');
  r.file('mentor', 'New text');
  r.ctx.ui.select = (_, choices) => choices.find(choice => choice.startsWith('✓'));
  await r.run('');
  assert.equal(r.prompt(), 'New text');
  assert.equal(r.branch.length, 1);
});

const teaching = '<!-- pi:project-learning -->\nGuide';
const request = { messages: [{ role: 'system' }, { role: 'user', content: 'Continue' }] };

test('opt-in records follow the project, not the branch or the session prompt', async t => {
  const r = fixture(t);
  const root = r.ctx.cwd;
  mkdirSync(join(root, '.git'));
  r.ctx.cwd = join(root, 'src');
  mkdirSync(r.ctx.cwd);
  const dir = join(root, '.agents/learning');
  await r.run('explain');
  assert.equal(existsSync(dir), false);
  r.file('mentor', teaching);
  await r.run('mentor');
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), '*\n');
  for (const file of ['current.md', 'profile.md', 'progress.md', 'lessons']) assert.ok(existsSync(join(dir, file)));
  assert.equal(r.emit('context_with_system', request), undefined);
  writeFileSync(join(dir, 'current.md'), 'Trace a value');
  writeFileSync(join(dir, 'progress.md'), 'Practised loops');
  writeFileSync(join(dir, 'lessons/loops.md'), 'Archived notes');
  const prompt = r.prompt();
  assert.match(prompt, /Guide\n\nProject learning records/);
  assert.doesNotMatch(prompt, /Trace a value|pi:project-learning/);
  const snapshot = () => r.emit('context_with_system', request)?.messages[1];
  assert.equal(snapshot().role, 'custom');
  assert.match(snapshot().content, /Practised loops/);
  assert.doesNotMatch(snapshot().content, /Archived notes/);
  assert.equal(request.messages.length, 2);
  await r.run('off');
  assert.equal(snapshot(), undefined);
  r.branch.pop();
  r.emit('session_start', { reason: 'resume' });
  assert.match(snapshot().content, /Trace a value/);
  r.ctx.cwd = mkdtempSync(join(root, 'other-'));
  mkdirSync(join(r.ctx.cwd, '.git'));
  r.prompt();
  assert.equal(snapshot(), undefined);
  assert.ok(existsSync(join(r.ctx.cwd, '.agents/learning/current.md')));
});

test('untrusted projects and redirected notes keep teaching without record access', async t => {
  const r = fixture(t);
  r.file('mentor', teaching);
  r.ctx.isProjectTrusted = () => false;
  await r.run('mentor');
  assert.equal(r.prompt(), 'Guide');
  const agents = join(r.ctx.cwd, '.agents');
  assert.equal(existsSync(agents), false);
  r.ctx.isProjectTrusted = () => true;
  symlinkSync(join(r.ctx.cwd, 'modes'), agents, 'junction');
  assert.equal(r.prompt(), 'Guide');
  assert.equal(existsSync(join(agents, 'learning')), false);
  assert.equal(r.notes.filter(([, level]) => level === 'warning').length, 2);
  r.file('mentor', '<!-- pi:project-learning -->');
  r.emit('session_start');
  assert.equal(r.prompt(), undefined);
});

test('bounded snapshots retain the next step without rewriting long notes', async t => {
  const r = fixture(t);
  r.file('mentor', teaching);
  await r.run('mentor');
  const path = join(r.ctx.cwd, '.agents/learning/current.md');
  const snapshot = () => {
    r.prompt();
    const { content } = r.emit('context_with_system', request).messages[1];
    return JSON.parse(content.slice(content.indexOf('\n') + 1))['current.md'];
  };
  const short = 'x'.repeat(2000);
  writeFileSync(path, short);
  assert.equal(snapshot(), short);
  const long = 'Trace a value\n' + short + '\n## Next step\nExplain the output';
  writeFileSync(path, long);
  const note = snapshot();
  assert.equal(note.length, 2000);
  assert.match(note, /^Trace a value.*middle omitted.*Explain the output$/s);
  assert.equal(readFileSync(path, 'utf8'), long);
});

test('fresh install offers both modes; personal overrides replace rather than merge', async t => {
  const r = fixture(t);
  const dir = join(r.ctx.cwd, 'modes');
  rmSync(dir, { recursive: true });
  const names = () => r.cmd.getArgumentCompletions('').map(item => item.value);
  assert.deepEqual(names(), ['explanatory', 'mentor', 'off']);
  assert.equal(r.prompt(), undefined);
  await r.run('explanatory');
  assert.match(r.prompt(), /Explain meaningful decisions/);
  assert.equal(existsSync(join(r.ctx.cwd, '.agents')), false);
  mkdirSync(dir);
  r.file('mentor', 'Personal instructions');
  await r.run('mentor');
  assert.deepEqual(names(), ['explanatory', 'mentor', 'off']);
  assert.equal(r.prompt(), 'Personal instructions');
  assert.equal(existsSync(join(r.ctx.cwd, '.agents')), false);
  rmSync(join(dir, 'mentor.md'));
  r.emit('session_start', { reason: 'reload' });
  assert.match(r.prompt(), /You guide the learning/);
  assert.ok(existsSync(join(r.ctx.cwd, '.agents/learning/current.md')));
});

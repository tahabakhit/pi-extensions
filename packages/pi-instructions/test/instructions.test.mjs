import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import instructions from '../src/index.js';

function setup(t, names = ['alpha', 'beta']) {
  const dir = mkdtempSync(join(tmpdir(), 'instructions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const prompts = names.map(name => ({
    name, source: 'prompt', sourceInfo: { path: join(dir, name + '.md') },
  }));
  writeFileSync(prompts[0].sourceInfo.path, '---\ndescription: First\n---\nPrefix.\n$ARGUMENTS');
  writeFileSync(prompts[1].sourceInfo.path, '---\nplacement: append\n---\nSuffix ${@:-value}.');
  const branch = [], events = {}, commands = {}, keys = {}, widgets = [];
  const ctx = {
    sessionManager: { getBranch: () => branch }, hasUI: true, mode: 'tui',
    ui: { notify() {}, setStatus() {}, setWidget: (_, lines) => widgets.push(lines),
      theme: { fg: (_, text) => text }, select: async () => undefined },
  };
  instructions({
    on: (name, fn) => (events[name] ??= []).push(fn),
    registerCommand: (name, cmd) => commands[name] = args => cmd.handler(args, ctx),
    registerShortcut: (name, cmd) => keys[name] = cmd,
    appendEntry: (customType, data) => branch.push({ type: 'custom', customType, data }),
    getCommands: () => [...prompts, { source: 'skill', name: 'other' }],
  });
  const emit = (name, e = {}) => events[name].map(fn => fn(e, ctx)).at(-1);
  const sections = () => {
    const sections = { existing: 'keep' };
    emit('before_agent_start', { systemPromptOptions: { sections } });
    return sections;
  };
  emit('session_start');
  return { ...commands, branch, sections, emit, keys, widgets, prompts };
}

test('mode is additive, cancellable and branch-aware', async t => {
  const { mode, branch, sections, emit, prompts } = setup(t);
  await mode('alpha');
  await mode('');
  await mode('other');
  assert.deepEqual(sections(), { existing: 'keep', instructions_mode: 'Prefix.' });
  assert.equal(branch.length, 1);
  await mode('off');
  emit('session_start');
  assert.deepEqual(sections(), { existing: 'keep' });
  branch.pop();
  emit('session_tree');
  assert.equal(sections().instructions_mode, 'Prefix.');
  prompts[0].sourceInfo.path = prompts[1].sourceInfo.path;
  emit('session_start');
  assert.equal(sections().instructions_mode, undefined);
});

test('stack snippets around normal messages only and preserve images', t => {
  const { snippets, emit, keys, widgets } = setup(t);
  assert.ok(keys['alt+s']);
  snippets('alpha');
  snippets('beta session');
  assert.match(widgets.at(-1).join(' '), /beta\*/);
  const input = (text, source = 'interactive', images) => emit('input', { text, source, images });
  assert.equal(input('/alpha').action, 'continue');
  assert.equal(input('hidden', 'extension').action, 'continue');
  assert.deepEqual(input('Hi', 'rpc', ['image']), {
    action: 'transform', text: 'Prefix.\n\nHi\n\nSuffix value.', images: ['image'],
  });
  assert.equal(input('Again').text, 'Again\n\nSuffix value.');
  snippets('beta off');
  assert.equal(input('Again').action, 'continue');
  snippets('alpha session');
  emit('session_tree');
  assert.equal(input('Again').action, 'continue');
});

test('native names can overlap control words without changing their meaning', async t => {
  const { mode, snippets, emit, sections } = setup(t, ['off', 'session']);
  await mode('/off');
  emit('session_start');
  assert.equal(sections().instructions_mode, 'Prefix.');
  await mode('off');
  assert.equal(sections().instructions_mode, undefined);
  snippets('/session next');
  assert.equal(emit('input', { text: 'Body' }).text, 'Body\n\nSuffix value.');
});

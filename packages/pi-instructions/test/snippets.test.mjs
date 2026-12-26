import assert from 'node:assert/strict';
import test from 'node:test';
import { installSnippets, SHORTCUT } from '../src/extension.js';
import { NEXT, openMenu, SESSION, widgetLines } from '../src/menu.js';
import { compose, loadSnippets, parseSnippet } from '../src/snippets.js';

const file = (meta, body) => `---\n${meta}\n---\n${body}\n`;

test('parses frontmatter, defaults, and rejects files without a body', () => {
  assert.deepEqual(parseSnippet('a.md', file('name: "A"\ndescription: d\nplacement: prepend\norder: 5', 'Body')), {
    id: 'a.md', name: 'A', description: 'd', placement: 'prepend', order: 5, body: 'Body',
  });
  const fallback = parseSnippet('b.md', file('placement: sideways', 'x'));
  assert.equal(fallback.name, 'b');
  assert.equal(fallback.placement, 'append');
  assert.equal(fallback.order, 9999);
  assert.equal(parseSnippet('c.md', file('name: C', '   ')), null);
  assert.equal(parseSnippet('d.md', 'no frontmatter'), null);
});

test('user directory overrides bundled snippets by filename and reports malformed files', () => {
  const tree = {
    '/bundled': { 'x.md': file('name: Bundled X\norder: 2', 'old'), 'y.md': file('placement: prepend', 'Y'), 'notes.txt': '' },
    '/user': { 'x.md': file('name: Mine\norder: 1', 'new'), 'bad.md': 'oops' },
  };
  const fs = {
    existsSync: dir => dir in tree,
    readdirSync: dir => Object.keys(tree[dir]),
    readFileSync: path => { const [, dir, name] = path.match(/^(\/\w+)\/(.+)$/); return tree[dir][name]; },
  };
  const { snippets, problems } = loadSnippets(['/bundled', '/missing', '/user'], fs);
  assert.deepEqual(snippets.map(s => [s.id, s.name, s.body, s.source]), [
    ['y.md', 'y', 'Y', '/bundled'],
    ['x.md', 'Mine', 'new', '/user'],
  ]);
  assert.deepEqual(problems, ['/user/bad.md: missing frontmatter or body']);
});

test('composes prepends, text, then appends in the given order', () => {
  const s = (id, placement, body) => ({ id, placement, body });
  assert.equal(compose('ask', [s(1, 'prepend', 'P1'), s(2, 'append', 'A1'), s(3, 'prepend', 'P2')]), 'P1\n\nP2\n\nask\n\nA1');
});

test('an unreadable snippet directory does not hide available snippets', () => {
  const fs = {
    existsSync: () => true,
    readdirSync(dir) {
      if (dir === '/unreadable') throw new Error('Permission denied');
      return ['writing.md'];
    },
    readFileSync: () => file('name: Writing', 'Edit this.'),
  };
  const { snippets, problems } = loadSnippets(['/bundled', '/unreadable'], fs);
  assert.deepEqual(snippets.map(snippet => snippet.name), ['Writing']);
  assert.deepEqual(problems, ['/unreadable: Permission denied']);
});

const sample = [
  { id: 'p.md', name: 'Plan', placement: 'prepend', order: 1, body: 'PLAN', description: '', source: '/b' },
  { id: 'v.md', name: 'Verify', placement: 'append', order: 1, body: 'VERIFY', description: '', source: '/b' },
];

function installWithList(snippets, mode = 'tui') {
  let onChange;
  const handlers = new Map(), commands = new Map(), shortcuts = new Map();
  const pi = {
    on: (event, fn) => handlers.set(event, fn),
    registerCommand: (name, options) => commands.set(name, options),
    registerShortcut: (key, options) => shortcuts.set(key, options),
  };
  const state = { widget: undefined, notes: [] };
  const ctx = {
    mode, hasUI: mode !== 'print',
    ui: {
      theme: { fg: (_c, t) => t, bold: t => t },
      setWidget: (_id, lines) => { state.widget = lines; },
      notify: (message, level) => state.notes.push([level, message]),
      custom: async factory => { factory({ requestRender() {} }, ctx.ui.theme, {}, () => {}); },
    },
  };
  class SettingsList {
    constructor(_items, _max, _theme, change) { onChange = change; this.capturesViewportInput = true; }
    render() { return []; } invalidate() {} handleInput() {}
  }
  installSnippets(pi, { bundledDir: '/b', agentDir: '/a', SettingsList, getSettingsListTheme: () => ({}),
    load: () => ({ snippets, problems: [] }) });
  return {
    handlers, commands, shortcuts, ctx, state,
    async set(id, value) { await commands.get('snippets').handler('', ctx); onChange(id, value); },
    input: (text, source = 'interactive') => handlers.get('input')({ text, source }, ctx),
  };
}

test('registers one command and the Alt+S shortcut, and no tools', () => {
  const rt = installWithList(sample);
  assert.deepEqual([...rt.commands.keys()], ['snippets']);
  assert.deepEqual([...rt.shortcuts.keys()], [SHORTCUT]);
});

test('a next-message snippet applies once, an every-message snippet stays on', async () => {
  const rt = installWithList(sample);
  await rt.set('p.md', NEXT);
  await rt.set('v.md', SESSION);
  assert.deepEqual(rt.state.widget, ['↑ prepend: Plan', '↓ append: Verify*']);
  assert.deepEqual(rt.input('do it'), { action: 'transform', text: 'PLAN\n\ndo it\n\nVERIFY' });
  assert.deepEqual(rt.input('again'), { action: 'transform', text: 'again\n\nVERIFY' });
  assert.deepEqual(rt.state.widget, ['↓ append: Verify*']);
});

test('injected messages and slash commands pass through without consuming toggles', async () => {
  const rt = installWithList(sample);
  await rt.set('p.md', NEXT);
  assert.deepEqual(rt.input('worker finished', 'extension'), { action: 'continue' });
  assert.deepEqual(rt.input('/skill:docs now'), { action: 'continue' });
  assert.deepEqual(rt.input('real'), { action: 'transform', text: 'PLAN\n\nreal' });
});

test('a new session clears toggles', async () => {
  const rt = installWithList(sample);
  await rt.set('v.md', SESSION);
  rt.handlers.get('session_start')({ reason: 'new' }, rt.ctx);
  assert.equal(rt.state.widget, undefined);
  assert.deepEqual(rt.input('hello'), { action: 'continue' });
});

test('outside the terminal UI the menu does not open and input is unchanged', async () => {
  const rt = installWithList(sample, 'rpc');
  rt.ctx.ui.custom = () => { throw new Error('rpc must not open custom UI'); };
  await rt.commands.get('snippets').handler('', rt.ctx);
  assert.equal(rt.state.notes.length, 1);
  assert.deepEqual(rt.input('hello'), { action: 'continue' });
});

test('RPC clients can arm and clear a snippet by filename without opening a menu', async () => {
  const rt = installWithList(sample, 'rpc');
  rt.ctx.ui.custom = () => { throw new Error('rpc must not open custom UI'); };
  const { handler } = rt.commands.get('snippets');
  await handler('v', rt.ctx);
  assert.deepEqual(rt.input('/review-change', 'rpc'), { action: 'continue' });
  assert.deepEqual(rt.input('draft', 'rpc'), { action: 'transform', text: 'draft\n\nVERIFY' });
  assert.deepEqual(rt.input('plain', 'rpc'), { action: 'continue' });
  await handler('v.md session', rt.ctx);
  assert.deepEqual(rt.input('one', 'rpc'), { action: 'transform', text: 'one\n\nVERIFY' });
  assert.deepEqual(rt.input('two', 'rpc'), { action: 'transform', text: 'two\n\nVERIFY' });
  await handler('v off', rt.ctx);
  assert.deepEqual(rt.input('plain', 'rpc'), { action: 'continue' });
});

test('invalid snippet names and states report warnings without changing input', async () => {
  const rt = installWithList(sample, 'rpc');
  const { handler } = rt.commands.get('snippets');
  await handler('missing', rt.ctx);
  await handler('v never', rt.ctx);
  await handler('v next extra', rt.ctx);
  assert.deepEqual(rt.state.notes.map(([level]) => level), ['warning', 'warning', 'warning']);
  assert.deepEqual(rt.input('plain', 'rpc'), { action: 'continue' });
});

test('widget shows nothing when every toggle is off', () => {
  assert.equal(widgetLines(sample, new Map(), { fg: (_c, t) => t }), undefined);
});

test('menu header and hint fit narrow terminals', async () => {
  const truncateToWidth = (text, width) => [...text].slice(0, width).join('');
  let component;
  const ctx = { ui: { custom: async factory => {
    component = factory({ requestRender() {} }, { fg: (_c, t) => t, bold: t => t }, {}, () => {});
  } } };
  class SettingsList { render(width) { return ['x'.repeat(width)]; } invalidate() {} handleInput() {} }
  await openMenu(ctx, { SettingsList, getSettingsListTheme: () => ({}), truncateToWidth },
    { snippets: sample, states: new Map(), onChange() {} });
  for (const width of [20, 40, 60]) {
    for (const line of component.render(width)) assert.ok([...line].length <= width, `${width}: ${line}`);
  }
});

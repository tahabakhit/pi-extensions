import assert from 'node:assert/strict';
import test from 'node:test';
import { contextSegment, installFooter, plain, renderFooter } from '../src/footer.js';

import { visibleWidth as widthOf, truncateToWidth } from '@earendil-works/pi-tui';
const host = { visibleWidth: widthOf, truncateToWidth };
const theme = { fg: (_color, text) => text };
const context = overrides => ({ mode: 'tui', cwd: '/home/fixture/projects/work',
  model: { id: 'gpt-6.1-sol', contextWindow: 1_000_000 }, thinkingLevel: 'high',
  getContextUsage: () => ({ percent: 24, tokens: 240_000, contextWindow: 1_000_000 }),
  sessionManager: { getSessionName: () => '' }, ...overrides });
const footerData = overrides => ({ getGitBranch: () => 'main',
  getExtensionStatuses: () => new Map(), ...overrides });

test('metadata is terminal-safe and unknown usage is not zero', () => {
  assert.equal(plain('\x1b[31mbad\x1b[0m\nname'), 'bad name');
  assert.equal(plain('\x1b]0;injected\x07safe'), 'safe');
  for (const percent of [null, undefined, NaN, -1]) {
    assert.deepEqual(contextSegment({ percent }), { text: '? ctx', color: 'muted' });
  }
  for (const [percent, color] of [[0,'mdLink'],[79,'mdLink'],[80,'warning'],[90,'error'],[135,'error']]) {
    assert.deepEqual(contextSegment({ percent }), { text: `${percent}% ctx`, color });
  }
});

test('one row keeps model and context ahead of directory and statuses', () => {
  const data = footerData({ getExtensionStatuses: () => new Map([['test','Search ready']]) });
  assert.match(renderFooter(context(), data, theme, 80, host)[0], /^work  main  Search ready +gpt-6.1-sol  high  24% ctx$/);
  for (let width = 0; width <= 120; width++) {
    const lines = renderFooter(context({cwd: '/deep/文界é😀-work'}), data, theme, width, host);
    assert.equal(lines.length, width ? 1 : 0);
    assert.ok(lines.every(line => widthOf(line) <= width));
    if (width >= 20) assert.match(lines[0], /gpt-6.1-sol .*24% ctx$/);
  }
  const ctx = context({ model: undefined, thinkingLevel: 'off', getContextUsage: () => undefined });
  assert.match(renderFooter(ctx, footerData({getGitBranch: () => null}), theme, 60, host)[0], /no model +\? ctx$/);
});

function runtime(mode = 'tui', extraHost = {}) {
  const handlers = new Map();
  const entries = [], renderers = new Map();
  const pi = { on: (event, fn) => handlers.set(event, fn),
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    registerEntryRenderer: (customType, fn) => renderers.set(customType, fn) };
  let editor, header, footer;
  const ui = {
    setEditorComponent: fn => { editor = fn; },
    setHeader: fn => { header = fn; },
    setFooter: fn => { footer = fn; },
  };
  installFooter(pi, { ...host, ...extraHost });
  const emit = (event, ctx = context({ mode, ui }), payload = {}) => handlers.get(event)?.(payload, ctx);
  return { emit, ui, entries, renderers,
    get editor() { return editor; }, get header() { return header; }, get footer() { return footer; } };
}

test('footer owns no header, editor, timestamps, or speed hooks in any mode', () => {
  for (const mode of ['tui', 'rpc', 'json', 'print']) {
    const r = runtime(mode);
    r.emit('session_start');
    assert.equal(r.editor, undefined);
    assert.equal(r.header, undefined);
    assert.equal(typeof r.footer, mode === 'tui' ? 'function' : 'undefined');
    assert.equal(r.renderers.size, 0);
    assert.deepEqual(r.entries, []);
    r.emit('session_shutdown');
  }
  const events = [];
  installFooter({ on: name => events.push(name) }, host);
  for (const removed of ['message_start', 'message_update', 'turn_end']) assert.ok(!events.includes(removed));
});

test('model changes refresh live context; footer subscriptions dispose exactly once', () => {
  const r = runtime();
  r.emit('session_start');
  let renders = 0, unsubscribes = 0;
  const tui = { requestRender: () => { renders++; } };
  const data = footerData({ onBranchChange: callback => {
    callback();
    return () => { unsubscribes++; };
  } });
  const f = r.footer(tui, theme, data);
  r.emit('model_select', context({ ui: r.ui, model: { id: 'changed' }, thinkingLevel: 'low' }));
  assert.match(f.render(120)[0], /changed +low/);
  assert.ok(renders >= 2);
  const replacement = r.footer(tui, theme, data);
  assert.equal(unsubscribes, 1);
  f.dispose();
  assert.equal(unsubscribes, 1, 'old component cleanup is idempotent');
  r.emit('session_shutdown');
  replacement.dispose();
  assert.equal(unsubscribes, 2);
  assert.deepEqual(replacement.render(120), []);
  r.emit('session_start');
  const resumed = r.footer(tui, theme, data);
  assert.match(resumed.render(120)[0], /gpt-6.1-sol/);
  r.emit('session_shutdown');
  assert.equal(unsubscribes, 3);
});

test('terminal repaints reuse context estimates and invalidate on branch, model and lifecycle changes', () => {
  const r = runtime();
  let leaf = null, reads = 0;
  const sessionManager = { getLeafId: () => leaf };
  const ctx = context({
    ui: r.ui, sessionManager,
    getContextUsage: () => { reads++; return { percent: reads }; },
  });
  r.emit('session_start', ctx);
  const footer = r.footer({ requestRender() {} }, theme, footerData({ onBranchChange: () => () => {} }));
  assert.match(footer.render(120)[0], /1% ctx/);
  assert.match(footer.render(80)[0], /1% ctx/);
  leaf = 'new-message';
  assert.match(footer.render(80)[0], /2% ctx/);
  ctx.model = { id: 'another-model' };
  assert.match(footer.render(80)[0], /3% ctx/);
  r.emit('agent_settled', ctx);
  assert.match(footer.render(80)[0], /4% ctx/);
  assert.equal(reads, 4);
});

test('Git checks are trusted, outside paint, and stale callbacks cannot mark another branch', () => {
  const jobs = [];
  const r = runtime('tui', { checkDirty: (_, done) => {
    const job = { done, kill() { this.killed = true; } };
    jobs.push(job);
    return job;
  }});
  let branch, trusted = false;
  const ctx = context({ui: r.ui, isProjectTrusted: () => trusted});
  r.emit('session_start', ctx);
  const f = r.footer({requestRender() {}}, theme, footerData({onBranchChange(fn) { branch = fn; return () => {}; }}));
  assert.equal(jobs.length, 0);
  trusted = true;
  branch(); branch();
  assert.ok(jobs[0].killed);
  jobs[0].done(true);
  assert.doesNotMatch(f.render(80)[0], /main\*/);
  jobs[1].done(true);
  assert.match(f.render(80)[0], /main\*/);
  assert.equal(jobs.length, 2);
  r.emit('agent_settled', ctx);
  f.dispose();
  assert.ok(jobs[2].killed);
  jobs[2].done(true);
  assert.deepEqual(f.render(80), []);
});

test('usage follows the selected backend, not the model ID, without duplicating the status', () => {
  const r = runtime();
  const select = provider => context({ ui: r.ui, model: { id: 'claude-sonnet', provider } });
  r.emit('session_start', select('openai-codex'));
  const statuses = new Map([['other', 'Ready']]);
  const f = r.footer({ requestRender() {} }, theme, footerData({
    onBranchChange: () => () => {}, getExtensionStatuses: () => statuses,
  }));
  assert.equal(f.render(80).length, 1);
  statuses.set('usage', '\x1b[2mclaude 30% wk · chatgpt 82% 5h 10% wk · openrouter $4.25\x1b[0m');
  const [top, usage] = f.render(80);
  assert.match(top, /^work  main  Ready +claude-sonnet/);
  assert.match(usage, /chatgpt +82% 5h +10% wk\s*$/);
  for (let width = 1; width <= 80; width++) {
    const lines = f.render(width);
    assert.ok(lines.every(line => widthOf(line) <= width));
    if (lines[1]) assert.equal(widthOf(lines[1]), width);
  }
  r.emit('model_select', select('openrouter'));
  assert.match(f.render(80)[1], /openrouter +\$4.25/);
  r.emit('model_select', select('anthropic'));
  assert.match(f.render(80)[1], /claude +weekly +30% left/);
  r.emit('model_select', select('openai'));
  assert.equal(f.render(80).length, 1);
  statuses.set('usage', 'Usage 20%');
  assert.match(f.render(80)[0], /Usage 20%/);
  r.emit('session_shutdown');
});

test('quota colors warn on low remaining capacity, not high remaining capacity', () => {
  const colors = new Map();
  const palette = { fg(color, text) { colors.set(text, color); return text; } };
  const data = footerData({ getExtensionStatuses: () => new Map([['usage', 'chatgpt 80% 5h 20% wk 0% mo']]) });
  renderFooter(context({ model: { provider: 'openai-codex' } }), data, palette, 80, host);
  assert.equal(colors.get('chatgpt'), 'accent');
  assert.equal(colors.get('80% 5h'), 'warning');
  assert.equal(colors.get('20% wk'), 'warning');
  assert.equal(colors.get('0% mo'), 'error');
});

test('quota loads automatically, throttles turns and ignores old backends and disposed requests', async () => {
  const jobs = [];
  const r = runtime('tui', { fetchQuota: (ctx, signal) => new Promise(resolve => jobs.push({ signal, resolve })) });
  const select = provider => context({ ui: r.ui, model: { id: 'model', provider } });
  const ctx = select('openai-codex');
  r.emit('session_start', ctx);
  const f = r.footer({ requestRender() {} }, theme, footerData({ onBranchChange: () => () => {} }));
  r.emit('agent_settled', ctx);
  assert.equal(jobs.length, 1);
  r.emit('model_select', select('anthropic'));
  assert.ok(jobs[0].signal.aborted);
  jobs[1].resolve('44% wk');
  jobs[0].resolve('90% wk');
  await Promise.resolve();
  assert.match(f.render(80)[1], /claude +weekly +44% left/);
  r.emit('model_select', ctx);
  assert.equal(f.render(80).length, 1);
  f.dispose();
  assert.ok(jobs[2].signal.aborted);
});

test('Codex checks the selected account only at its official endpoint', async () => {
  const { fetchQuota } = await import('../src/quota.js');
  const claims = { 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture' } };
  const apiKey = `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;
  const ctx = { model: { provider: 'openai-codex', baseUrl: 'https://chatgpt.com/backend-api' },
    modelRegistry: { isUsingOAuth: () => true, getApiKeyAndHeaders: async () => ({ ok: true, apiKey }) } };
  const request = async (url, options) => {
    assert.equal(url, 'https://chatgpt.com/backend-api/wham/usage');
    assert.equal(options.headers['chatgpt-account-id'], 'fixture');
    return { ok: true, json: async () => ({ rate_limit: {
      primary_window: { limit_window_seconds: 18000, used_percent: 19 },
      secondary_window: { limit_window_seconds: 604800, used_percent: 90 },
    } }) };
  };
  const signal = new AbortController().signal;
  assert.equal(await fetchQuota(ctx, signal, undefined, request), '81% 5h 10% wk');
  ctx.model.baseUrl = 'https://example.org';
  assert.equal(await fetchQuota(ctx, signal, undefined, assert.fail), undefined);
});

test('weekly quota centers under model, effort and context', () => {
  const ctx = context({ model: { id: 'gpt-6.3-astra', provider: 'openai-codex' }, thinkingLevel: 'medium' });
  const data = footerData({ getExtensionStatuses: () => new Map([['usage', 'chatgpt 92% wk']]) });
  const colors = new Map();
  const palette = { fg(color, text) { colors.set(text, color); return text; } };
  const [top, bottom] = renderFooter(ctx, data, palette, 80, host);
  assert.equal(colors.get('weekly'), colors.get('medium'));
  assert.ok(top.endsWith('gpt-6.3-astra  medium  24% ctx '));
  assert.equal(bottom, '   chatgpt     weekly  92% left'.padStart(80));
});

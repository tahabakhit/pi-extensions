// Usage: node test/host-smoke.mjs /path/to/pi-coding-agent /path/to/pi-ui
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [hostArg, packageArg] = process.argv.slice(2);
assert.ok(hostArg && packageArg, 'Pass an installed Pi directory and the Pi UI package');
const host = path.resolve(hostArg);
const candidate = path.resolve(packageArg);
const { loadExtensions } = await import(pathToFileURL(path.join(host, 'dist/core/extensions/loader.js')));
async function check() {
  const manifest = JSON.parse(fs.readFileSync(path.join(candidate, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@tahabakhit/pi-ui');
  const result = await loadExtensions(manifest.pi.extensions.map(entry => path.join(candidate, entry)), candidate);
  assert.deepEqual(result.errors, []);
  assert.equal(result.extensions.length, 1);
  const [extension] = result.extensions;
  const entries = [];
  result.runtime.appendEntry = (customType, data) => entries.push({ customType, data });
  assert.equal(extension.tools.size, 0);
  assert.equal(extension.toolRenderers.length, 1);
  const { transformer, messageTypes } = extension.markdownTransformer;
  assert.deepEqual([...messageTypes], ['user', 'assistant']);
  const source = '```chart\ndata:\nLatency 42\n```';
  const render = (messageType, isStreaming) => transformer(source, { messageType, isStreaming, availableWidth: 80 });
  assert.ok(render('user', false).includes('› You\n\n' + source));
  assert.ok(render('assistant', true).endsWith('\n\n' + source));
  assert.match(render('assistant', false), /◆ Pi[\s\S]*Latency █+/);
  assert.equal(transformer('', { messageType: 'assistant' }), '');
  assert.equal(extension.commands.size, 0);
  assert.ok(!extension.handlers.has('message_update'), 'No speed measurement hook');
  assert.equal(extension.entryRenderers.size, 2);
  const emit = async (event, payload, ctx) => {
    for (const handler of extension.handlers.get(event) ?? []) await handler(payload, ctx);
  };
  let editor, footer, subscriptions = 0, disposed = 0;
  const ui = {
    setEditorComponent: factory => { editor = factory; },
    setHeader() { throw new Error('The header must remain native'); },
    setFooter: factory => { footer = factory; },
  };
  const ctx = {
    mode: 'tui', cwd: candidate, ui,
    model: { id: 'fixture-model', contextWindow: 100000 }, thinkingLevel: 'medium',
    getContextUsage: () => ({ percent: 25, tokens: 25000, contextWindow: 100000 }),
    sessionManager: { getLeafId: () => 'fixture-user', getBranch: () => [{ type: 'custom', customType: 'statusline-stamp', data: { at: 1000 } }] },
  };
  const theme = { fg: (_color, value) => value };
  for (const type of ['statusline-stamp', 'pi-stamp']) {
    const renderer = extension.entryRenderers.get(type);
    assert.equal(typeof renderer, 'function');
    const component = renderer({ data: { timestamp: 1000 } }, {}, theme);
    assert.match(component.render(80)[0], /\d{2}:\d{2}:\d{2}/);
  }
  const data = {
    getGitBranch: () => 'main', getExtensionStatuses: () => new Map(),
    onBranchChange: () => { subscriptions++; return () => { disposed++; }; },
  };
  for (const reason of ['startup', 'reload']) {
    await emit('session_start', { reason }, ctx);
    assert.equal(editor, undefined, 'keep the native editor');
    assert.equal(typeof footer, 'function');
    const f = footer?.({ requestRender() {} }, theme, data);
    if (f) {
      assert.match(f.render(120)[0], /fixture-model +medium/);
      assert.equal(f.render(120).length, 1);
      assert.match(f.render(120)[0], /25% ctx$/);
      await emit('model_select', {}, { ...ctx, model: { ...ctx.model, id: 'changed' } });
      assert.match(f.render(120)[0], /changed/);
    }
    const before = entries.length;
    await emit('message_end', { message: { role: 'user', timestamp: Date.now() - 1000 } }, ctx);
    await emit('message_start', { message: { role: 'assistant' } }, ctx);
    await emit('message_end', { message: { role: 'assistant', stopReason: 'stop', usage: { output: 100 } } }, ctx);
    await emit('turn_end', { outcome: 'completed', message: { role: 'assistant', stopReason: 'stop' } }, ctx);
    await emit('agent_end', {}, ctx);
    assert.equal(entries.length - before, 1, 'Assistant timestamp waits for settlement');
    await emit('agent_settled', { aborted: false }, ctx);
    assert.equal(entries.length - before, 2, 'Exactly one timestamp writer');
    if (f) assert.doesNotMatch(f.render(120).join('\n'), /t\/s|avg/);
    await emit('session_shutdown', { reason: 'reload' }, ctx);
    f?.dispose();
    if (f) assert.deepEqual(f.render(80), []);
  }
  assert.equal(subscriptions, 2);
  assert.equal(disposed, subscriptions);
  for (const mode of ['rpc', 'json', 'print']) {
    const other = { ...ctx, mode, ui: new Proxy({}, { get() { throw new Error(`${mode} must not access UI`); } }) };
    const before = entries.length;
    await emit('session_start', { reason: 'startup' }, other);
    await emit('message_end', { message: { role: 'user', timestamp: Date.now() } }, other);
    await emit('turn_end', { outcome: 'completed', message: { role: 'assistant', stopReason: 'stop' } }, other);
    await emit('agent_settled', { aborted: false }, other);
    await emit('session_shutdown', { reason: 'quit' }, other);
    assert.equal(entries.length, before);
  }
  console.log('Pi UI loader, historical renderers, and lifecycle passed.');
}
await check();

import test from 'node:test';
import assert from 'node:assert/strict';
import output from '../output.ts';

const codex = { id: 'test', provider: 'openai-codex', api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api' };
const api = { id: 'gpt-5', provider: 'openai', api: 'openai-responses', baseUrl: 'https://api.openai.com/v1' };
function setup(model, flag = true) {
  const events = {};
  let command;
  const ctx = { model, isIdle: () => true, hasPendingMessages: () => false, ui: { notify() {} } };
  output({
    on: (name, fn) => events[name] = fn,
    registerCommand: (name, spec) => command = args => spec.handler(args, ctx),
  }, () => ({ models: [{ slug: 'test', support_verbosity: flag }] }));
  const request = (text = {}) => events.before_provider_request({ payload: { model: model.id, input: [], text } }, ctx);
  return { events, command, request, ctx };
}

test('no overrides by default, on unknown endpoints, or without capability evidence', async () => {
  for (const model of [codex, { ...api, baseUrl: 'https://proxy.invalid' }, { ...api, id: 'unknown' }]) {
    const h = setup(model, false);
    assert.equal(h.request(), undefined);
    await h.command('verbosity high');
    assert.equal(h.request(), undefined);
  }
});

test('Codex verbosity preserves provider fields and clears on navigation', async () => {
  const h = setup(codex);
  await h.command('verbosity high');
  const text = Object.freeze({ verbosity: 'low', format: { type: 'text' } });
  assert.deepEqual(h.request(text).text, { ...text, verbosity: 'high' });
  h.events.session_tree();
  assert.equal(h.request(), undefined);
});

test('strict output format is one user task only, never a notification or queued follow-up', async () => {
  const h = setup(api);
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
  await h.command('format ' + JSON.stringify(schema));
  h.events.before_agent_start({ messageType: 'custom' });
  assert.equal(h.request(), undefined);
  h.events.agent_settled();
  h.events.before_agent_start({ messageType: 'user' });
  const user = () => h.events.message_start({ message: { role: 'user' } });
  user();
  assert.deepEqual(h.request().text.format.schema, schema);
  assert.equal(h.request({ format: { type: 'text' } }).text.format.type, 'text');
  user();
  assert.equal(h.request(), undefined);
  await h.command('format {}');
  h.events.before_agent_start({ messageType: 'user' });
  assert.equal(h.request(), undefined);
});

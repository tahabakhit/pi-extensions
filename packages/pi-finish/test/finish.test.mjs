import assert from 'node:assert/strict';
import { test } from 'node:test';
import finish, { endsWithPromise } from '../src/index.js';

// Minimal stand-in for Pi's ExtensionAPI.
function fakePi() {
  const handlers = {};
  let active = ['read', 'bash', 'edit', 'write'];
  const pi = {
    entries: [], sent: [], tools: {}, commands: {},
    on(name, fn) { (handlers[name] ??= []).push(fn); },
    registerTool(def) { pi.tools[def.name] = def; },
    registerCommand(name, def) { pi.commands[name] = def; },
    appendEntry(customType, data) { pi.entries.push({ type: 'custom', customType, data }); },
    getActiveTools: () => active,
    setActiveTools(names) { active = names; },
    sendUserMessage(text) { pi.sent.push(text); },
    async emit(name, event, ctx = {}) {
      let result;
      for (const fn of handlers[name] ?? []) {
        const next = await fn(event, ctx);
        if (!next) continue;
        result = next;
        if (name === 'agent_before_settle') event = { ...event, ...next };
      }
      return result;
    },
  };
  return pi;
}

const settle = (messages = [], extra = {}) => ({ outcome: 'completed', continue: false, entries: [], context: { llmMessages: messages }, ...extra });
const say = (text, toolCall = false) => ({ role: 'assistant', content: [{ type: 'text', text }, ...(toolCall ? [{ type: 'toolCall' }] : [])] });
const tool = async (pi, id, toolName, args, isError = false) => {
  await pi.emit('tool_execution_start', { toolCallId: id, toolName, args });
  await pi.emit('tool_execution_end', { toolCallId: id, toolName, isError });
};

test('finish nudges once for an edit with no later bash command', async () => {
  const pi = fakePi();
  finish(pi);
  await pi.emit('before_agent_start', { messageType: 'user' });
  await tool(pi, '1', 'edit', { path: 'a.js' });
  const first = await pi.emit('agent_before_settle', settle());
  assert.equal(first.continue, true);
  assert.match(first.entries[0].content, /a\.js/);
  assert.equal(await pi.emit('agent_before_settle', settle()), undefined, 'only once per prompt');
});

test('a successful verification after the edit satisfies the gate; a failed one does not', async () => {
  const pi = fakePi();
  finish(pi);
  await tool(pi, '1', 'write', { path: 'b.go' });
  await tool(pi, '2', 'bash', { command: 'go test ./...' }, true);
  assert.ok(await pi.emit('agent_before_settle', settle()));

  const ok = fakePi();
  finish(ok);
  await tool(ok, '1', 'write', { path: 'b.go' });
  await tool(ok, '2', 'bash', { command: 'go test ./...' });
  assert.equal(await ok.emit('agent_before_settle', settle()), undefined);
});

test('inspection and commands that can hide failure leave edits unchecked', async () => {
  for (const command of ['git status --short', 'echo npm test', 'npm test || true', 'npm test | tee test.log', 'npm test &', 'npm run check --dry-run']) {
    const pi = fakePi();
    finish(pi);
    await tool(pi, 'edit', 'write', { path: 'task.js' });
    await tool(pi, 'check', 'bash', { command });
    assert.ok(await pi.emit('agent_before_settle', settle()), command);
  }
});

test('a bash command running in parallel does not cover an edit that finished after it started', async () => {
  const pi = fakePi();
  finish(pi);
  await pi.emit('tool_execution_start', { toolCallId: 'b', toolName: 'bash', args: {} });
  await tool(pi, 'e', 'edit', { path: 'c.ts' });
  await pi.emit('tool_execution_end', { toolCallId: 'b', toolName: 'bash', isError: false });
  assert.match((await pi.emit('agent_before_settle', settle())).entries[0].content, /c\.ts/);
});

test('verification cannot clear a newer edit to the same path', async () => {
  const pi = fakePi();
  finish(pi);
  await tool(pi, 'first', 'edit', { path: 'c.ts' });
  await pi.emit('tool_execution_start', { toolCallId: 'old-check', toolName: 'bash', args: { command: 'npm --prefix extensions run check' } });
  await tool(pi, 'newer', 'edit', { path: 'c.ts' });
  await pi.emit('tool_execution_end', { toolCallId: 'old-check', toolName: 'bash', isError: false });
  assert.match((await pi.emit('agent_before_settle', settle())).entries[0].content, /c\.ts/);
});

test('changing session branches clears pending edits and starts the gate again', async () => {
  const pi = fakePi();
  finish(pi);
  await tool(pi, 'first', 'edit', { path: 'old.js' });
  assert.ok(await pi.emit('agent_before_settle', settle()));
  await pi.emit('session_tree', {});
  assert.equal(await pi.emit('agent_before_settle', settle()), undefined);
  await tool(pi, 'second', 'edit', { path: 'new.js' });
  assert.match((await pi.emit('agent_before_settle', settle())).entries[0].content, /new\.js/);
});

test('promise detection ignores questions, tool calls and "let me know"', () => {
  assert.ok(endsWithPromise(say('Parser done. Next, I will run the integration tests.')));
  assert.ok(!endsWithPromise(say('Should I proceed with the migration?')));
  assert.ok(!endsWithPromise(say('I will run the tests.', true)));
  assert.ok(!endsWithPromise(say('All checks pass. Let me know if you want more.')));
  assert.ok(!endsWithPromise(say('I will run the tests. All tests passed.')));
});

test('IDE edits, including codemode nested calls, need a later command; terminal input does not', async () => {
  const pi = fakePi();
  finish(pi);
  await tool(pi, 'c1/1', 'replace', { path: 'src/x.ts' });
  const nudge = await pi.emit('agent_before_settle', settle());
  assert.match(nudge.entries[0].content, /src\/x\.ts/);

  const checked = fakePi();
  finish(checked);
  await tool(checked, 'c1/1', 'insert', { path: 'src/x.ts' });
  await tool(checked, 'c1/2', 'remote_bash', { command: 'npm test' });
  assert.equal(await checked.emit('agent_before_settle', settle()), undefined);

  const terminal = fakePi();
  finish(terminal);
  await tool(terminal, '1', 'write', { path: 'shell:dev', text: 'q' });
  assert.equal(await terminal.emit('agent_before_settle', settle()), undefined);
});

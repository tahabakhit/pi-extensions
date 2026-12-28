// Usage: node test/workflow-smoke.mjs /path/to/pi-coding-agent
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [hostArg] = process.argv.slice(2);
assert.ok(hostArg, 'Pass the directory of an installed Pi coding agent.');
const host = resolve(hostArg);
const { RpcClient } = await import(pathToFileURL(join(host, 'dist/modes/rpc/rpc-client.js')));
const manifest = JSON.parse(await readFile(join(host, 'package.json'), 'utf8'));
const workspace = dirname(dirname(fileURLToPath(import.meta.url)));
const scratch = await mkdtemp(join(tmpdir(), 'pi-workflow-smoke-'));
const agentDir = join(scratch, 'agent');
const cwd = join(scratch, 'project');
const provider = join(scratch, 'provider.mjs');
const ai = pathToFileURL(resolve(host, '../pi-ai/dist/index.js')).href;
const client = new RpcClient({
  cliPath: join(host, manifest.bin.pi),
  cwd,
  env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: '1' },
  provider: 'workflow-fixture',
  model: 'fixture',
  args: ['--offline', '--no-session', '--extension', provider],
});

function lastUserText(messages) {
  const user = messages.findLast(message => message.role === 'user');
  assert.ok(user, 'A real user message reached the fixture provider.');
  return typeof user.content === 'string' ? user.content
    : user.content.filter(content => content.type === 'text').map(content => content.text).join('\n');
}

async function run(message) {
  const events = await client.promptAndWait(message, undefined, 8000);
  assert.ok(events.some(event => event.type === 'message_end' && event.message?.role === 'assistant'));
  assert.ok(!events.some(event => event.message?.errorMessage), 'The fixture provider answered without errors.');
  return events;
}

try {
  const prompts = join(agentDir, 'prompts');
  await Promise.all([mkdir(prompts, { recursive: true }), mkdir(cwd)]);
  await writeFile(join(prompts, 'fixture-note.md'), 'Fixture note: ${@:-default}');
  await writeFile(join(agentDir, 'settings.json'), JSON.stringify({
    packages: [workspace],
    extensions: ['-builtin:mcp', '-builtin:codemode', '-builtin:tool-search'],
  }));
  await writeFile(provider, `
    import { createAssistantMessageEventStream } from ${JSON.stringify(ai)};
    export default function (pi) {
      let step = 0;
      const text = value => ({ type: 'text', text: value });
      const tool = (id, name, args) => ({ type: 'toolCall', id, name, arguments: args });
      const continuation = [
        tool('edit', 'write', { path: 'fixture.txt', content: 'fixture change' }),
        text('Created the fixture.'),
        tool('inspect', 'bash', { command: 'pwd' }),
        text('Inspected the fixture checkout.'),
        tool('failed-check', 'bash', { command: 'false' }),
        text('The check failed.'),
      ];
      pi.registerProvider('workflow-fixture', {
        baseUrl: 'http://127.0.0.1:1',
        apiKey: 'fixture',
        api: 'openai-completions',
        models: [{
          id: 'fixture', name: 'Fixture', input: ['text'], reasoning: false,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 32768, maxTokens: 1024,
        }],
        streamSimple(model, context) {
          const stream = createAssistantMessageEventStream();
          const block = JSON.stringify(context.messages).includes('Confirm fixture continuation')
            ? continuation[step++] ?? text('Unexpected continuation.')
            : text('Fixture reply.');
          const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
          const message = { role: 'assistant', content: [block],
            api: model.api, provider: model.provider, model: model.id, usage,
            stopReason: block.type === 'toolCall' ? 'toolUse' : 'stop', timestamp: Date.now() };
          stream.push({ type: 'start', partial: { ...message, content: [] } });
          stream.push({ type: 'done', reason: message.stopReason, message });
          stream.end();
          return stream;
        },
      });
    }
  `);
  await client.start();
  const commands = await client.getCommands();
  for (const name of ['flow', 'goal', 'progress', 'plan', 'btw', 'persistent', 'openai', 'codex-compact', 'mode', 'snippets', 'rex', 'agents']) {
    assert.ok(commands.some(command => command.name === name && command.source === 'extension'), name);
  }
  assert.ok(commands.some(c => c.name === 'fixture-note' && c.source === 'prompt'));
  assert.ok(!commands.some(c => c.name === 'code-review'));
  await run('/rex review --staged cancellation');
  assert.match(lastUserText(await client.getMessages()), /Scope and focus: "--staged cancellation"/);
  await run('/rex review');
  assert.match(lastUserText(await client.getMessages()), /Scope and focus: "working changes"/);
  await run('/fixture-note "retry handling"');
  assert.equal(lastUserText(await client.getMessages()), 'Fixture note: retry handling');
  await client.prompt('/snippets fixture-note next');
  await run('Check this change.');
  assert.equal(lastUserText(await client.getMessages()), 'Fixture note: default\n\nCheck this change.');
  await run('Reply to the next fixture.');
  const nextMessage = lastUserText(await client.getMessages());
  assert.equal(nextMessage, 'Reply to the next fixture.');

  const events = await run('/goal Confirm fixture continuation');
  const appended = events.filter(event => event.type === 'entry_appended').map(event => event.entry);
  assert.deepEqual(appended.filter(entry => entry.type === 'custom_message').map(entry => entry.customType),
    ['pi-goal:continue', 'pi-goal:continue']);
  assert.equal(appended.filter(entry => entry.customType === 'pi-goal:v1').at(-1)?.data.status, 'paused');
  assert.equal(await readFile(join(cwd, 'fixture.txt'), 'utf8'), 'fixture change');
  console.log('Pi RPC verified /rex review, user templates and one-shot snippets, passive progress, and Goal pausing.');
} finally {
  await client.stop();
  await rm(scratch, { recursive: true, force: true });
}

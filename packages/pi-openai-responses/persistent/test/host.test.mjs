import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as zlib from "node:zlib";
import { Socket } from "node:net";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

import { catalog } from './catalog.mjs';
const sdk = process.env.PI_TEST_SDK || '@earendil-works/pi-coding-agent';
// Separate process per test file. No network, provider environment or user resources.
const home = mkdtempSync(join(import.meta.dirname, ".home-"));
after(() => rmSync(home, { recursive: true, force: true }));
const path = process.env.PATH;
const extension = resolve(import.meta.dirname, '..');
process.env = { HOME: home, PATH: path, PI_CODING_AGENT_DIR: home, PI_OFFLINE: "1" };
Socket.prototype.connect = () => { throw new Error("Offline test: socket blocked"); };
const requests = [];
const item = { type: "compaction", id: "cp_1", encrypted_content: "opaque-test" };
const reply = { type: "message", id: "msg_1", role: "assistant", status: "completed",
  content: [{ type: "output_text", text: "Offline handoff", annotations: [] }] };

function stream(output, tokens = 100) {
  const events = [];
  for (const [output_index, item] of output.entries()) {
    events.push({ type: "response.output_item.added", output_index, item });
    if (item.type === "message") {
      events.push({ type: "response.content_part.added", output_index, content_index: 0,
        part: { type: "output_text", text: "", annotations: [] } });
      events.push({ type: "response.output_text.delta", output_index, content_index: 0, delta: item.content[0].text });
    }
    events.push({ type: "response.output_item.done", output_index, item });
  }
  events.push({ type: "response.completed", response: {
    id: "resp_test", status: "completed", output, usage: { input_tokens: tokens, output_tokens: 5, total_tokens: tokens + 5 },
  } });
  return new Response(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const body = JSON.parse(new Headers(init.headers).get("content-encoding") === "zstd"
    ? zlib.zstdDecompressSync(init.body).toString() : init.body);
  requests.push({ url, body });
  if (body.reasoning?.effort === 'persistent' ||
      body.input.some(i => i.type === 'configuration_update' && i.reasoning?.effort === 'persistent')) {
    return Response.json({ error: { message: "Invalid value: 'persistent'" } }, { status: 400 });
  }
  if (body.input.at(-1)?.type === 'compaction_trigger') return stream([item]);
  return respond(body);
};

let respond;
writeFileSync(join(home, 'models_cache.json'), JSON.stringify(catalog));
process.env.CODEX_HOME = home;
const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } =
  await import(sdk);
const claims = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "fake" } })).toString("base64url");
const authPath = join(home, "auth.json");
writeFileSync(authPath, JSON.stringify({ "openai-codex": {
  type: "oauth", access: "stub." + claims + ".stub", refresh: "fake", accountId: "fake", expires: Date.now() + 3600000,
} }));
const runtime = await ModelRuntime.create({ authPath, modelsPath: join(home, "models.json") });

const active = body => (body.input.findLast(i => i.type === 'configuration_update')?.reasoning.effort ?? body.reasoning?.effort) === 'disabled';
const clock = 'clock__curr_time';
async function start(t, manager = SessionManager.create(home, home), extensionFactories = [], extraPaths = [], bindings = {}) {
  requests.length = 0;
  respond = () => stream([reply]);
  const model = runtime.getModels('openai-codex').find(m => m.id === 'gpt-6.3-astra');
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true, keepRecentTokens: 10 }, retry: { enabled: false }, transport: 'sse',
  });
  const opts = { cwd: home, agentDir: home, settingsManager };
  const resourceLoader = new DefaultResourceLoader({ ...opts, extensionFactories, noSkills: true, noPromptTemplates: true,
    noThemes: true, additionalExtensionPaths: [resolve(extension, '..'), ...extraPaths] });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const { session } = await createAgentSession({ ...opts, resourceLoader, modelRuntime: runtime,
    sessionManager: manager, model, thinkingLevel: 'medium' });
  t.after(() => session.dispose());
  await session.bindExtensions(bindings);
  return session;
}

test('real Pi queue, normal baseline, and disk resume', async t => {
  const s = await start(t);
  await s.prompt('ordinary');
  await s.prompt('/persistent on');
  assert.ok(!s.getActiveToolNames().includes(clock));
  respond = async () => {
    respond = () => stream([reply]);
    await s.followUp('unrelated queued request');
    return stream([reply]);
  };
  await s.prompt('persistent');
  assert.deepEqual(requests.map(r => active(r.body)), [false, true, false]);
  const followInput = JSON.stringify(requests[2].body.input);
  assert.match(followInput, /Persistent mode has ended/);
  assert.ok(followInput.lastIndexOf('Persistent mode has ended') < followInput.lastIndexOf('unrelated queued request'));
  const taskPrefix = requests[1].body.input;
  assert.equal(taskPrefix.at(-1).reasoning.effort, 'disabled');
  assert.deepEqual(requests[2].body.input.slice(0, taskPrefix.length), taskPrefix);
  const prefix = requests[0].body.input;
  assert.deepEqual(requests[1].body.input.slice(0, prefix.length), prefix);
  assert.deepEqual(requests.map(r => r.body.reasoning.effort), ['medium', 'medium', 'medium']);
  assert.ok(!s.getActiveToolNames().includes(clock));
  const resumed = await start(t, SessionManager.open(s.sessionManager.getSessionFile()));
  await resumed.prompt('ordinary after resume');
  assert.ok(!resumed.getActiveToolNames().includes(clock));
  assert.equal(active(requests.at(-1).body), false);
});

test('real Pi automatic compaction with pi-compact preserves the original deadline', async t => {
  const s = await start(t);
  await s.prompt('ordinary');
  requests.length = 0;
  await s.prompt('/persistent on');
  respond = () => {
    respond = () => stream([reply]);
    return stream([{ type: 'function_call', id: 'fc_1', call_id: 'call_1',
      name: clock, arguments: '{}', status: 'completed' }], s.model.contextWindow - 100);
  };
  await s.prompt('work and verify');
  const maintenance = requests.find(r => r.body.input.at(-1)?.type === 'compaction_trigger')?.body;
  assert.ok(maintenance);
  const work = requests.map(r => r.body).filter(active);
  assert.deepEqual(maintenance.input.slice(0, work[0].input.length), work[0].input);
  assert.equal(work.length, 2);
  assert.ok(s.sessionManager.getBranch().some(e => e.type === 'compaction'));
  const checkpoint = work[1].input.findIndex(i => i.type === 'compaction');
  assert.ok(checkpoint >= 0);
  assert.ok(active(work[1]));
  const deadlines = work.map(body => JSON.stringify(body).match(/Finish by ([0-9TZ.:-]+)/)?.[1]);
  assert.ok(deadlines[0]);
  assert.equal(deadlines[0], deadlines[1]);
});

test('cancel a real Pi request and verify the next prompt is ordinary', async t => {
  const s = await start(t);
  await s.prompt('/persistent on');
  respond = () => {
    void s.abort();
    return stream([reply]);
  };
  await s.prompt('cancel');
  assert.ok(!s.getActiveToolNames().includes(clock));
  respond = () => stream([reply]);
  await s.prompt('ordinary');
  assert.deepEqual(requests.map(r => active(r.body)), [true, false]);
});

test('steering after a final answer keeps persistent effort; changing thinking preserves prefix', async t => {
  const s = await start(t);
  await s.prompt('ordinary');
  await s.prompt('/persistent on');
  respond = async () => {
    respond = () => stream([reply]);
    s.setThinkingLevel('high');
    await s.steer('verify');
    await s.followUp('separate task');
    return stream([reply]);
  };
  await s.prompt('work');
  assert.deepEqual(requests.map(r => active(r.body)), [false, true, true, false]);
  const [, first, steer, follow] = requests.map(r => r.body);
  assert.deepEqual(steer.input.slice(0, first.input.length), first.input);
  assert.deepEqual(follow.input.slice(0, steer.input.length), steer.input);
  assert.equal(follow.input.findLast(i => i.type === 'configuration_update').reasoning.effort, 'high');
});

test('a custom notification neither takes the armed task nor disarms it', async t => {
  const s = await start(t);
  await s.prompt('/persistent on');
  await s.sendCustomMessage({ customType: 'worker', content: 'result', display: false }, { triggerTurn: true });
  await s.prompt('real task');
  await s.prompt('ordinary');
  assert.deepEqual(requests.map(r => active(r.body)), [false, true, false]);
});

test('agent_before_settle continuation retains the same budget and effort', async t => {
  let once = true;
  const s = await start(t, undefined, [pi => pi.on('agent_before_settle', event => {
    if (!once) return;
    once = false;
    return { continue: true, entries: [...event.entries, { type: 'custom_message',
      customType: 'verify', display: false, content: 'check' }] };
  })]);
  await s.prompt('/persistent on');
  await s.prompt('work');
  await s.prompt('ordinary');
  assert.deepEqual(requests.map(r => active(r.body)), [true, true, false]);
  const [first, second, third] = requests.map(r => r.body);
  assert.deepEqual(second.input.slice(0, first.input.length), first.input);
  assert.deepEqual(third.input.slice(0, second.input.length), second.input);
});

test('first persistent task replays from disk with normal effort restored, then can rearm', async t => {
  const s = await start(t);
  await s.prompt('/persistent on');
  await s.prompt('first task');
  const first = requests.at(-1).body;
  assert.ok(active(first));
  assert.equal(first.reasoning.effort, 'disabled');
  const resumed = await start(t, SessionManager.open(s.sessionManager.getSessionFile()));
  await resumed.prompt('ordinary');
  await resumed.prompt('/persistent on');
  await resumed.prompt('second task');
  await resumed.prompt('ordinary too');
  assert.deepEqual(requests.map(r => active(r.body)), [false, true, false]);
  let prefix = first.input;
  for (const { body } of requests) {
    assert.deepEqual(body.input.slice(0, prefix.length), prefix);
    prefix = body.input;
  }
});

test('a non-retryable provider error cannot pass persistent effort to a queued follow-up', async t => {
  const s = await start(t);
  await s.prompt('/persistent on');
  respond = async () => {
    respond = () => stream([reply]);
    await s.followUp('new work');
    return Response.json({ error: { message: 'bad request' } }, { status: 400 });
  };
  await s.prompt('invalid task');
  assert.deepEqual(requests.map(r => active(r.body)), [true, false]);
});

test('cleared steering resubmitted verbatim as a follow-up is ordinary', async t => {
  const s = await start(t);
  await s.prompt('/persistent on');
  respond = async () => {
    respond = () => stream([reply]);
    await s.steer('continue');
    s.clearQueue();
    await s.followUp('continue');
    return stream([reply]);
  };
  await s.prompt('first');
  assert.deepEqual(requests.map(r => active(r.body)), [true, false]);
  assert.match(JSON.stringify(requests[1].body.input), /Persistent mode has ended/);
});

test('real steer during preparation remains part of the task', async t => {
  let s;
  s = await start(t, undefined, [pi => pi.on('before_agent_start', async () => {
    await s.steer('also verify');
  })]);
  await s.prompt('/persistent on');
  await s.prompt('work');
  assert.ok(active(requests[0].body));
  assert.match(JSON.stringify(requests[0].body.input), /also verify/);
});

test('independent Flow launch uses confirmed effort through a real remote checkpoint, not the next task', async t => {
  const notices = [];
  let approvals = 0;
  const s = await start(t, undefined, [], [resolve(extension, '../../pi-flow')], {
    mode: 'tui', uiContext: {
      setStatus() {}, setWidget() {}, notify: text => notices.push(text),
      select: async (_, choices) => { approvals++; return choices[1]; },
    },
  });
  const goal = () => s.sessionManager.getBranch().findLast(e => e.customType === 'pi-goal:v1')?.data;
  await s.prompt('ordinary');
  requests.length = 0;
  await s.prompt('/persistent on');
  const call = (name, args, tokens) => stream([{ type: 'function_call', id: 'fc_' + name,
    call_id: 'call_' + name, name, arguments: JSON.stringify(args), status: 'completed' }], tokens);
  writeFileSync(join(home, 'fixture.txt'), 'verified');
  respond = () => {
    respond = () => {
      respond = () => stream([reply]);
      return call('goal_complete', { goal_id: goal().id, summary: 'Read fixture.txt and verified its contents.' });
    };
    return call('read', { path: 'fixture.txt' }, s.model.contextWindow - 100);
  };
  await s.prompt('/goal Read and verify fixture.txt');
  await s.waitForIdle();
  assert.equal(approvals, 1, notices.join('\n'));
  assert.equal(goal().status, 'complete', JSON.stringify(goal()));
  assert.ok(s.sessionManager.getBranch().some(e => e.type === 'compaction'));
  assert.equal(requests.filter(r => active(r.body)).length, 2);
  await s.prompt('/flow');
  assert.match(notices.at(-1), /Goal complete/);
  await s.prompt('ordinary follow-up');
  assert.equal(active(requests.at(-1).body), false);
});

test('extension-issued user messages cannot take an armed persistent task', async t => {
  const s = await start(t);
  await s.prompt('/persistent on');
  await s.sendUserMessage('automated planning request');
  await s.prompt('user task');
  assert.deepEqual(requests.map(r => active(r.body)), [false, true]);
});

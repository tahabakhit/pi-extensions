import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as zlib from "node:zlib";
import { Socket } from "node:net";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

// Separate process per test file. No network, provider environment or user resources.
const home = mkdtempSync(join(import.meta.dirname, ".home-"));
after(() => rmSync(home, { recursive: true, force: true }));
const path = process.env.PATH;
const extension = process.env.COMPACT_REFERENCE ?? resolve(import.meta.dirname, "../..");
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

let fail, workTokens, unsafeRecovery;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const body = JSON.parse(new Headers(init.headers).get("content-encoding") === "zstd"
    ? zlib.zstdDecompressSync(init.body).toString() : init.body);
  requests.push({ url, body });
  if (url.pathname.endsWith("/messages")) {
    const events = [
      { type: "message_start", message: { id: "msg_1", role: "assistant", content: [], usage: { input_tokens: 20, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Native handoff" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } },
      { type: "message_stop" },
    ];
    return new Response(events.map(e => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n").join(""),
      { headers: { "content-type": "text/event-stream" } });
  }
  if (url.pathname.endsWith("/responses/compact")) {
    return fail ? fail() : Response.json({ output: [item], usage: { input_tokens: 100, output_tokens: 5, total_tokens: 105 } });
  }
  if (unsafeRecovery && body.tool_choice === "none") return stream([item]);
  if (body.context_management) return stream([item, reply]);
  if (body.input?.at(-1)?.type === "compaction_trigger") return stream([item]);
  return stream([reply], workTokens);
};

const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } =
  await import("@earendil-works/pi-coding-agent");
const claims = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "fake" } })).toString("base64url");
const authPath = join(home, "auth.json");
writeFileSync(authPath, JSON.stringify({ "openai-codex": {
  type: "oauth", access: "stub." + claims + ".stub", refresh: "fake", accountId: "fake", expires: Date.now() + 3600000,
} }));
const runtime = await ModelRuntime.create({ authPath, modelsPath: join(home, "models.json") });
await runtime.setRuntimeApiKey("openai", "offline-only");
await runtime.setRuntimeApiKey("anthropic", "offline-only");

function seed(manager, model) {
  for (const content of ["Old history ".repeat(300), "Later user turn".repeat(100), "Tail"]) {
    manager.appendMessage({ role: "user", content, timestamp: Date.now() });
    manager.appendMessage({ role: "assistant", api: model.api, provider: model.provider, model: model.id,
      timestamp: Date.now(), content: [{ type: "text", text: "Completed" }], stopReason: "stop",
      usage: { input: 500, output: 5, totalTokens: 505, cacheRead: 0, cacheWrite: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
  }
}

async function start(t, { provider = "openai", settings = {}, manager, model, automatic = false } = {}) {
  requests.length = 0;
  fail = undefined;
  workTokens = undefined;
  unsafeRecovery = false;
  writeFileSync(join(home, "pi-codex-compact.json"), JSON.stringify({ maxRetries: 0, ...settings }));
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: automatic, keepRecentTokens: 10 }, retry: { enabled: false }, transport: "sse",
  });
  const cwd = home, agentDir = home;
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager,
    // Pi 1.10 treats assistant timestamps <= the checkpoint as pre-compaction.
    // A synchronous fixture can start its next response in that same millisecond.
    extensionFactories: automatic ? [pi => {
      pi.on("session_compact", async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    }] : [],
    additionalExtensionPaths: [extension], noSkills: true, noPromptTemplates: true, noThemes: true });
  await resourceLoader.reload();
  const loaded = resourceLoader.getExtensions();
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.extensions.filter(e => e.commands.has("codex-compact")).length, 1);
  const sessionManager = manager ?? SessionManager.create(home, home);
  model ??= runtime.getModels(provider)[0];
  if (!manager) seed(sessionManager, model);
  const { session } = await createAgentSession({
    cwd, agentDir, resourceLoader, settingsManager, modelRuntime: runtime, sessionManager,
    model, thinkingLevel: "off", tools: ["read"],
  });
  t.after(() => session.dispose());
  await session.bindExtensions({});
  return session;
}

test("Codex Remote V2 appends one trigger and publishes the checkpoint", async t => {
  const session = await start(t, { provider: "openai-codex" });
  const result = await session.compact();
  assert.equal(requests.length, 1);
  const { body } = requests[0];
  assert.equal(body.input.at(-1).type, "compaction_trigger");
  assert.equal(body.input.filter(i => i.type === "compaction_trigger").length, 1);
  const tools = body.tools ?? body.input.find(i => i.type === "additional_tools").tools;
  assert.deepEqual(tools.map(tool => tool.name), ["read"]);
  assert.equal(result.details.protocol, "remote-v2");
  assert.deepEqual(result.details.replacementHistory.at(-1), item);
});

test("unary → disk resume → work request replays exactly once", async t => {
  const session = await start(t);
  const result = await session.compact();
  assert.equal(requests.length, 1);
  assert.match(requests[0].url.pathname, /responses\/compact$/);
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(result.details.protocol, "responses-compact");
  assert.deepEqual(result.details.replacementHistory, [item]);
  assert.ok(!JSON.stringify(result).includes("offline-only"));
  const file = session.sessionManager.getSessionFile();
  session.dispose();
  const resumed = await start(t, { manager: SessionManager.open(file) });
  await resumed.prompt("Resume");
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body.input.filter(i => i.type === "compaction"), [item]);
  assert.equal(requests[0].body.input.at(-1).content[0].text, "Resume");
  assert.ok(!JSON.stringify(requests[0].body.input).includes("Old history"));
});

test("fork and reload preserve replay across same-provider model and protocol changes", async t => {
  const session = await start(t);
  await session.compact();
  const manager = SessionManager.forkFrom(session.sessionManager.getSessionFile(), home, home);
  const fork = await start(t, { manager, settings: { protocol: "remote-v2" } });
  const other = runtime.getModels("openai").find(m => m.api === fork.model.api && m.id !== fork.model.id);
  await fork.setModel(other);
  await fork.reload();
  await fork.prompt("New work ".repeat(500));
  await fork.prompt("Latest turn");
  const result = await fork.compact();
  assert.equal(result.details.protocol, "remote-v2");
  assert.equal(result.details.modelId, other.id);
  assert.equal(requests.length, 3);
  for (const { body } of requests) assert.deepEqual(body.input.filter(i => i.type === "compaction"), [item]);
});

test("experimental context management retains only checkpoint and completed suffix", async t => {
  const session = await start(t, { settings: { protocol: "context-management" } });
  const result = await session.compact();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.tool_choice, "none");
  assert.deepEqual(result.details.replacementHistory, [item, reply]);
});

test("malformed unary response yields Pi native summary, not another protocol", async t => {
  const session = await start(t);
  fail = () => Response.json({ output: [] });
  const result = await session.compact();
  assert.match(result.summary, /Offline handoff/);
  assert.deepEqual(requests.map(r => r.url.pathname.split("/").pop()), ["compact", "responses"]);
});

test("disabled stays native even on supported APIs", async t => {
  const session = await start(t, { settings: { enabled: false } });
  const result = await session.compact();
  assert.match(result.summary, /Offline handoff/);
  assert.equal(requests.length, 1);
  assert.match(requests[0].url.pathname, /\/responses$/);
});

test("unsupported API compacts natively even with a forced protocol", async t => {
  const session = await start(t, { provider: "anthropic", settings: { protocol: "remote-v2" } });
  const result = await session.compact();
  assert.match(result.summary, /Native handoff/);
  assert.equal(requests.length, 1);
  assert.match(requests[0].url.pathname, /\/messages$/);
});

test("cancellation discards late success without native fallback", async t => {
  const session = await start(t);
  fail = () => {
    session.abortCompaction();
    return Response.json({ output: [item], usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 } });
  };
  await assert.rejects(session.compact(), /cancel|abort/i);
  assert.equal(requests.length, 1);
  assert.ok(!session.sessionManager.getBranch().some(e => e.type === "compaction"));
});

test("compatible provider change transfers through issuer once; only plaintext reaches target", async t => {
  const session = await start(t);
  await session.compact();
  runtime.registerProvider("alternate", {
    baseUrl: "https://alternate.invalid/v1", api: "openai-responses", apiKey: "fixture",
    models: [{ id: "alt", name: "Alternate", reasoning: false, input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 8192 }],
  });
  t.after(() => runtime.unregisterProvider("alternate"));
  await session.setModel(runtime.getModels("alternate")[0]);
  requests.length = 0;
  await session.prompt("Transfer please");
  await session.prompt("Second turn");
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[0].body.input.filter(i => i.type === "compaction"), [item]);
  for (const { url, body } of requests.slice(1)) {
    assert.equal(url.hostname, "alternate.invalid");
    assert.ok(JSON.stringify(body).includes("Offline handoff"));
    assert.ok(!JSON.stringify(body).includes(item.encrypted_content));
  }
});

test("an incompatible provider never receives encrypted state", async t => {
  const session = await start(t);
  await session.compact();
  await session.setModel(runtime.getModels("anthropic")[0]);
  requests.length = 0;
  await session.prompt("New route");
  assert.equal(requests.length, 1);
  assert.match(requests[0].url.pathname, /\/messages$/);
  assert.ok(!JSON.stringify(requests[0].body).includes(item.encrypted_content));
});

for (const checkpointRecovery of ["summarize", "cancel"]) {
  test("failure after checkpoint: " + checkpointRecovery, async t => {
    const session = await start(t, { settings: { checkpointRecovery } });
    await session.compact();
    await session.prompt("More work ".repeat(500));
    await session.prompt("Latest turn");
    requests.length = 0;
    fail = () => Response.json({ output: [] });
    if (checkpointRecovery === "cancel") {
      await assert.rejects(session.compact(), /cancel|abort/i);
      assert.equal(requests.length, 1);
      assert.equal(session.sessionManager.getBranch().filter(e => e.type === "compaction").length, 1);
    } else {
      const result = await session.compact();
      assert.match(result.summary, /Offline handoff/);
      assert.equal(requests.length, 2);
      assert.equal(requests[1].body.tool_choice, "none");
      assert.deepEqual(requests[1].body.tools, []);
    }
    for (const { body } of requests) assert.deepEqual(body.input.filter(i => i.type === "compaction"), [item]);
  });
}

test("unsafe recovery hands only visible history to native summarization", async t => {
  const session = await start(t);
  await session.compact();
  await session.prompt("More work ".repeat(500));
  await session.prompt("Latest turn");
  requests.length = 0;
  fail = () => Response.json({ output: [] });
  unsafeRecovery = true;
  const result = await session.compact();
  assert.match(result.summary, /Offline handoff/);
  // Pi may summarize a split turn separately.
  assert.ok(requests.length >= 3);
  assert.equal(requests[1].body.tool_choice, "none");
  for (const { body } of requests.slice(2)) assert.ok(!JSON.stringify(body).includes(item.encrypted_content));
});

test("OAuth boundary rejection pauses that operation until reload", async t => {
  const session = await start(t);
  fail = () => Response.json({ error: { code: "hardened_oauth_rule_missing",
    type: "rejected_by_hardened_oauth_boundary", message: "Denied" } }, { status: 403 });
  await session.compact();
  await session.prompt("More work ".repeat(500));
  await session.prompt("Latest turn");
  await session.compact();
  assert.equal(requests.filter(r => r.url.pathname.endsWith("/compact")).length, 1);
  fail = undefined;
  await session.reload();
  await session.prompt("Fresh work ".repeat(500));
  await session.prompt("Latest turn");
  assert.equal((await session.compact()).details.protocol, "responses-compact");
});

test("threshold management continues at most once even if the continuation compacts", async t => {
  const session = await start(t, { automatic: true, settings: { protocol: "context-management" } });
  workTokens = session.model.contextWindow - 100;
  await session.prompt("Do the work");
  const work = requests.filter(r => !r.body.context_management);
  assert.equal(work.length, 2);
  assert.deepEqual(work[1].body.input.filter(i => i.type === "compaction"), [item]);
  assert.equal(requests.filter(r => r.body.context_management).length, 2);
});

test('real Responses session reserves schema for user input and resets after use', {
  skip: !!process.env.COMPACT_REFERENCE,
}, async t => {
  const model = runtime.getModels('openai').find(m => m.id === 'gpt-5.4');
  assert.ok(model);
  const s = await start(t, { model });
  await s.prompt('/openai verbosity high');
  await s.prompt('/openai format {"type":"object","properties":{"ok":{"type":"boolean"}},"additionalProperties":false,"required":["ok"]}');
  await s.sendUserMessage('extension prompt');
  await s.prompt('explicit task');
  await s.prompt('ordinary follow-up');
  assert.deepEqual(requests.map(r => r.body.text?.format?.type), [undefined, 'json_schema', undefined]);
  assert.ok(requests.every(r => r.body.text.verbosity === 'high'));
  await s.prompt('/openai reset');
  await s.prompt('defaults');
  assert.equal(requests.at(-1).body.text?.verbosity, undefined);
});

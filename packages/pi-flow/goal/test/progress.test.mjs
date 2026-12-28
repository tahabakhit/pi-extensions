import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, after } from "node:test";

const pkg = process.env.PROGRESS_COMPARE_PATH || fileURLToPath(new URL("../progress/index.ts", import.meta.url));
const home = mkdtempSync(join(tmpdir(), "pi-progress-"));
after(() => rmSync(home, { recursive: true, force: true }));
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "agent");
process.env.PI_OFFLINE = "1";
const sdk = await import("@earendil-works/pi-coding-agent");
const agentDir = sdk.getAgentDir();
assert.equal(agentDir, join(home, "agent"));
mkdirSync(agentDir);
const path = join(agentDir, "pi-progress.json");
const step = (text, status = "pending") => ({ text, status });
const active = step("Inspect", "in_progress");
const blocked = step("Publish", "blocked");
const finished = step("Inspect", "completed");

async function start(t, mode, sm = sdk.SessionManager.inMemory(home)) {
  const resourceLoader = new sdk.DefaultResourceLoader({ cwd: home, agentDir, additionalExtensionPaths: [pkg] });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const { session } = await sdk.createAgentSession({ cwd: home, agentDir, resourceLoader, sessionManager: sm });
  t.after(() => session.dispose());
  const widgets = [], notices = [], choices = [], errors = [];
  const ui = {
    theme: { fg: (_, text) => text, bold: text => text, strikethrough: text => text,
      getFgAnsi: () => "" },
    notify: message => notices.push(message),
    setWidget(key, value) {
      assert.equal(key, "progress");
      widgets.push(value);
    },
    async select(_, options) {
      const choice = choices.shift();
      if (choice !== undefined) assert.ok(options.includes(choice), JSON.stringify(options));
      return choice;
    },
  };
  await session.bindExtensions({ mode, uiContext: ["rpc","tui"].includes(mode) ? ui : undefined,
    onError: error => errors.push(error) });
  t.after(() => assert.deepEqual(errors, []));
  const runner = session.extensionRunner;
  const tool = runner.getToolDefinition("update_progress");
  assert.ok(tool);
  assert.match(tool.promptGuidelines.join(" "), /Use update_progress for multi-step work/);
  assert.equal(tool.parameters.additionalProperties, false);
  assert.equal(tool.parameters.properties.steps.items.additionalProperties, false);
  assert.equal(tool.parameters.properties.steps.maxItems, 50);
  assert.equal(runner.getToolDefinition("update_todo_list"), undefined);
  const command = runner.getCommand("progress");
  assert.ok(command);
  session.agent.state.messages.push({ role: "assistant", timestamp: 1, stopReason: "toolUse",
    content: [{ type: "toolCall", id: "outer", name: "codemode", arguments: {} }] });
  const ctx = runner.createToolContext("outer");
  const call = steps => ctx.executeTool("update_progress", { steps });
  const update = async steps => {
    const outcome = await call(steps);
    assert.equal(outcome.isError, false, JSON.stringify(outcome.result.content));
    return outcome.result;
  };
  return { sm, runner, session, call, update, widgets, notices, choices, ui,
    lines: () => widgets.at(-1)?.join("\n") ?? "",
    command: args => command.handler(args, runner.createCommandContext()) };
}

for (const mode of ["print", "json", "rpc"]) {
  test(mode + ": real Pi validation, nested execution, clear and command guards", async t => {
    const h = await start(t, mode);
    const wide = step("e\u0301".repeat(503));
    assert.deepEqual((await h.update([{ ...wide, reason: "ignored" }])).details.steps, [wide]);
    const result = await h.update([active, { ...blocked, reason: "approval" }]);
    assert.deepEqual(result.details, { version: 5, steps: [active, step("Publish — approval", "blocked")] });
    assert.equal(result.content[0].text, "Progress updated: 0 of 2 complete; 1 in progress; 1 blocked.");
    for (const bad of [[active, active], [step(" ")], [step("x".repeat(504))],
      [{ ...active, extra: 1 }], Array(51).fill(finished), [step("x", "unknown")]]) {
      assert.equal((await h.call(bad)).isError, true);
    }
    if (mode === "rpc") {
      assert.match(h.lines(), /Inspect/);
      assert.match(h.lines(), /approval/);
      await h.command("clear extra");
      assert.match(h.notices.at(-1), /Usage/);
      await h.command("settings");
      assert.match(h.notices.at(-1), /pi-progress.json/);
      await h.command("clear");
      assert.equal(h.lines(), "");
      await h.update(result.details.steps);
      assert.match(h.lines(), /Inspect/);
    } else {
      await assert.rejects(h.command("clear"), /TUI or RPC/);
      assert.deepEqual(h.widgets, []);
    }
    assert.equal((await h.update([])).content[0].text, "Progress cleared.");
    assert.equal(h.lines(), "");
  });
}

test("session branch: legacy, malformed, errored, completion and empty snapshots", async t => {
  const sm = sdk.SessionManager.inMemory(home);
  const append = (toolName, details, isError = false) => sm.appendMessage({
    role: "toolResult", toolName, details, content: [], toolCallId: "id", isError, timestamp: 1,
  });
  const legacy = append("update_todo_list", { version: 3, todos: [{ step: "Deploy", status: "blocked", reason: "owner" }] });
  append("todo_widget", { version: 5, steps: [active] });
  append("update_progress", { version: 5, steps: [active, active] });
  append("update_progress", { version: 5, steps: [] }, true);
  const h = await start(t, "rpc", sm);
  assert.match(h.lines(), /Deploy — owner/);
  const tree = async id => {
    sm.branch(id);
    await h.runner.emit({ type: "session_tree", newLeafId: id });
  };
  for (const [toolName, details] of [
    ["todo_widget", { version: 1, items: [active] }],
    ["update_todo_list", { version: 2, todos: [{ step: "Inspect", status: "pending" }] }],
    ["update_progress", { version: 4, steps: [{ ...blocked, text: "Inspect", reason: "review" }] }],
  ]) {
    await tree(append(toolName, details));
    assert.match(h.lines(), /Inspect/);
  }
  const done = append("update_progress", { version: 5, steps: [finished] });
  await tree(done);
  assert.match(h.lines(), /Inspect/);
  await h.runner.emit({ type: "session_start", reason: "reload" });
  assert.equal(h.lines(), "");
  await tree(legacy);
  assert.match(h.lines(), /Deploy/);
  await tree(append("update_progress", { version: 5, steps: [] }));
  assert.equal(h.lines(), "");
  const summary = [{ role: "compactionSummary", summary: "Earlier", timestamp: 3, tokensBefore: 100 }];
  await tree(legacy);
  assert.deepEqual(await h.runner.emitContext([]), []);
  const restored = await h.runner.emitContext(summary);
  assert.equal(restored[1].display, false);
  assert.match(restored[1].content, /Deploy/);
  await h.update([]);
  assert.deepEqual(await h.runner.emitContext(summary), restored);
  assert.equal((await h.runner.emitContext([{ ...summary[0], timestamp: 4 }])).length, 1);
});

test("old boundary survives updates; matching direct evidence needs no injected copy", async t => {
  const h = await start(t, "rpc");
  const summary = { role: "branchSummary", summary: "start", timestamp: 9 };
  const old = { role: "custom", customType: "progress-status", display: false, timestamp: 0,
    details: { version: 4 }, content: "[PI PROGRESS STATUS v4]\nCurrent progress steps as JSON data:\n" +
      JSON.stringify({ steps: [active] }) };
  await h.runner.emitContext([summary, old]);
  const result = await h.update([blocked]);
  assert.deepEqual(await h.runner.emitContext([summary]), [summary, old]);
  const evidence = [{ ...summary, timestamp: 10 },
    { role: "assistant", content: [{ type: "toolCall", name: "update_progress", id: "call",
      arguments: { steps: [blocked] } }] },
    { role: "toolResult", toolName: "update_progress", toolCallId: "call", isError: false, ...result }];
  assert.deepEqual(await h.runner.emitContext(evidence), evidence);
  const signal = AbortSignal.abort();
  const tool = h.runner.getToolDefinition("update_progress");
  await assert.rejects(tool.execute("abort", { steps: [] }, signal, undefined,
    h.runner.createToolContext("abort", signal)), { name: "AbortError" });
  assert.match(h.lines(), /Publish/);
});

test("disk resume: successful v5 result, frozen summary epoch, later clear", async t => {
  const sm = sdk.SessionManager.create(home);
  sm.appendMessage({ role: "assistant", content: [{ type: "toolCall", id: "tool", name: "update_progress",
    arguments: { steps: [active] } }], timestamp: 2, stopReason: "toolUse" });
  sm.appendMessage({ role: "toolResult", toolName: "update_progress", toolCallId: "tool",
    content: [{ type: "text", text: "Progress updated." }], isError: false, timestamp: 3,
    details: { version: 5, steps: [active] } });
  sm.appendCompaction("Summary", null, 100);
  const file = sm.getSessionFile();
  const h = await start(t, "rpc", sdk.SessionManager.open(file));
  assert.match(h.lines(), /Inspect/);
  const restored = await h.runner.emitContext(h.sm.buildSessionContext().messages);
  assert.equal(restored[1].customType, "progress-status");
  h.sm.appendMessage({ role: "toolResult", toolName: "update_progress", toolCallId: "clear",
    isError: false, timestamp: 4, content: [], details: { version: 5, steps: [] } });
  const next = await start(t, "rpc", sdk.SessionManager.open(file));
  assert.equal(next.lines(), "");
  const messages = await next.runner.emitContext(next.sm.buildSessionContext().messages);
  assert.equal(messages[1].content, restored[1].content);
});

test("TUI: bounded rendering, unsafe text, disclosure and stable mount", async t => {
  const { visibleWidth } = await import("@earendil-works/pi-tui");
  const h = await start(t, "tui");
  const unsafe = step("\x1b]0;evil\x07Ready\u202e界");
  const result = await h.update([unsafe, active, blocked]);
  assert.equal(result.details.steps[0].text, unsafe.text);
  const factory = h.widgets.at(-1);
  const terminal = { rows: 36 };
  const component = factory({ terminal, requestRender() {} }, h.ui.theme);
  const lines = component.render(80);
  assert.match(lines.join("\n"), /Ready/);
  assert.doesNotMatch(lines.join("\n"), /evil|\u202e|\x1b/);
  for (const rows of [0, 1, 2, 9, 36]) {
    terminal.rows = rows;
    for (const width of [1, 2, 5, 30, 80]) {
      const text = component.render(width);
      assert.ok(text.length <= Math.min(rows, Math.max(4, Math.floor(rows / 3))));
      assert.ok(text.every(line => visibleWidth(line) <= width));
    }
  }
  function click() {
    for (const type of ["press", "release", "click"]) component.handleMouse({ type, button: "left",
      x: 2, y: 0, screenX: 2, screenY: 0, width: 80, height: component.render(80).length,
      shift: false, alt: false, ctrl: false, clickCount: 1 });
  }
  click();
  assert.equal(component.render(80).length, 1);
  await h.update([active]);
  assert.equal(h.widgets.at(-1), factory);
  assert.equal(component.render(80).length, 1);
  click();
  assert.match(component.render(80).join("\n"), /Inspect/);
});

test("settings: nested fields, top-level overrides, bad style, invalid file", async t => {
  t.after(() => rmSync(path, { force: true }));
  writeFileSync(path, JSON.stringify({ widget: { enabled: false, maxVisibleItems: 1 },
    enabled: true, blockedStyle: { icon: "\x1b[31m!" } }));
  const h = await start(t, "rpc");
  await h.update([step("Omitted"), active, blocked]);
  assert.match(h.lines(), /Inspect/);
  assert.doesNotMatch(h.lines(), /Omitted/);
  assert.match(h.lines(), /blocked/);
  assert.ok(h.notices.length > 0);
  writeFileSync(path, "{");
  await h.runner.emit({ type: "session_start", reason: "reload" });
  assert.match(h.notices.at(-1), /Invalid/i);
  assert.equal(readFileSync(path, "utf8"), "{");
});

test("completion expires once, without identical updates extending the clock", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(t, "rpc");
  await h.update([active]);
  await h.update([finished]);
  assert.match(h.lines(), /1\/1/);
  t.mock.timers.tick(2000);
  await h.update([finished]);
  t.mock.timers.tick(999);
  assert.match(h.lines(), /1\/1/);
  t.mock.timers.tick(1);
  assert.equal(h.lines(), "");
  await h.update([finished]);
  assert.match(h.lines(), /Inspect/);
  await h.update([active]);
  await h.update([finished]);
  await h.update([blocked]);
  t.mock.timers.tick(3000);
  assert.match(h.lines(), /Publish/);
});

test("native settings dialogs save immediately and refuse damaged files", { skip: !!process.env.PROGRESS_COMPARE_PATH }, async t => {
  t.after(() => rmSync(path, { force: true }));
  writeFileSync(path, JSON.stringify({ custom: "kept", widget: { enabled: true } }));
  const h = await start(t, "tui");
  await h.update([active]);
  h.choices.push("enabled: true", "Back");
  await h.command("settings");
  assert.equal(h.widgets.at(-1), undefined);
  assert.deepEqual(JSON.parse(readFileSync(path)), { custom: "kept", widget: { enabled: true }, enabled: false });
  writeFileSync(path, "{");
  h.choices.push("enabled: false", "Back");
  await h.command("settings");
  assert.equal(readFileSync(path, "utf8"), "{");
  assert.match(h.notices.at(-1), /Cannot save/);
});

test("native menu: manual hide, pin, duplicate identity and single-use rules", { skip: !!process.env.PROGRESS_COMPARE_PATH }, async t => {
  const h = await start(t, "rpc");
  const select = async (...choices) => {
    h.choices.push(...choices, "Close");
    await h.command("");
    assert.deepEqual(h.choices, []);
  };
  const widget = (...args) => select("Widget view", ...args);
  const message = () => h.runner.emit({ type: "message_start", message: { role: "user", content: "GO" } });
  const settled = aborted => h.runner.emit({ type: "agent_settled", aborted });
  await h.update([active, step("Inspect")]);
  await select("Task items", "2. Inspect", "Remove item from display");
  await h.update([step("Inspect"), active]);
  assert.equal(h.lines().match(/Inspect/g).length, 1);
  await h.update([active]);
  await h.update([active, step("Inspect")]);
  assert.equal(h.lines().match(/Inspect/g).length, 2);
  await widget("Hide widget");
  await h.update([active]);
  assert.equal(h.lines(), "");
  await widget("Show widget");
  await widget("Pin widget");
  await widget("Automatic compaction", "Next consumed user message");
  await message();
  assert.match(h.lines(), /Inspect/);
  await widget("Unpin widget");
  await message();
  assert.doesNotMatch(h.lines(), /Inspect/);
  await widget("Show detailed view");
  await widget("Automatic compaction", "Next eligible future user cycle settled");
  await message();
  await settled(true);
  await settled(false);
  assert.match(h.lines(), /Inspect/);
  await message();
  await settled(false);
  assert.doesNotMatch(h.lines(), /Inspect/);
});

test("Codemode result survives reload and nested clear", { skip: !!process.env.PROGRESS_COMPARE_PATH }, async t => {
  const h = await start(t, "rpc");
  await h.update([active]);
  assert.equal(h.sm.getBranch().at(-1)?.customType, "pi-progress-nested");
  await h.command("clear");
  await h.session.reload();
  assert.match(h.lines(), /Inspect/);
  h.session.agent.state.messages.push({ role: "assistant", timestamp: 1, stopReason: "toolUse",
    content: [{ type: "toolCall", id: "outer2", name: "codemode", arguments: {} }] });
  const outcome = await h.session.extensionRunner.createToolContext("outer2").executeTool("update_progress", { steps: [] });
  assert.equal(outcome.isError, false);
  await h.session.reload();
  assert.equal(h.lines(), "");
});

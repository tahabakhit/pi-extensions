import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createCodexCompactSettingsRuntime, normalizeCodexCompactSettings } from "../src/settings.ts";
import { showCodexCompactMenu } from "../src/settings-menu.ts";

function fixture(t) {
  const dir = mkdtempSync(join(import.meta.dirname, ".settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  return { path, runtime: createCodexCompactSettingsRuntime(path) };
}

const owner = {
  signal: new AbortController().signal, isCurrent: () => true,
  isPaused: () => false, hasCheckpoint: () => false, canReplayCheckpoint: () => false,
};

test("defaults and profile validation include Pi 1.10 built-ins", () => {
  assert.deepEqual(normalizeCodexCompactSettings({}), {
    enabled: true, apiProfiles: {}, protocol: "auto", checkpointRecovery: "summarize",
    requestTimeoutMs: 300000, replacementTokenBudget: 64000, maxRetries: 2, notifyOnFallback: true,
  });
  for (const key of ["google-interactions", "openai-responses", "x y", "a\u00a0b", "__proto__"]) {
    assert.equal(normalizeCodexCompactSettings({ apiProfiles: { [key]: "codex-responses-v1" } }), undefined);
  }
  for (const invalid of [{ maxRetries: 3 }, { requestTimeoutMs: 1 }, { protocol: "other" }]) {
    assert.equal(normalizeCodexCompactSettings(invalid), undefined);
  }
});

test("native menu saves only explicit changes, escapes without compacting, RPC never opens UI", async t => {
  const { path, runtime } = fixture(t);
  writeFileSync(path, '{"other":123}');
  await runtime.reload();
  const choices = [1, 1, 1, undefined, undefined];
  const notes = [];
  let compacted = 0;
  const ctx = { mode: "tui", hasUI: true, compact: () => compacted++, ui: {
    notify: message => notes.push(message),
    select: async (_, labels) => labels[choices.shift()],
  } };
  await showCodexCompactMenu(runtime, ctx, owner);
  assert.deepEqual(JSON.parse(readFileSync(path)), { other: 123, protocol: "remote-v2" });
  assert.equal(compacted, 0);
  choices.push(0);
  await showCodexCompactMenu(runtime, { ...ctx, mode: "rpc" }, owner);
  assert.ok(notes.at(-1).includes(path));
  await assert.rejects(showCodexCompactMenu(runtime, { ...ctx, mode: "json" }, owner));
  assert.equal(compacted, 0);
  await showCodexCompactMenu(runtime, ctx, owner);
  assert.equal(compacted, 1);
});

test("an edit cannot make the settings too large to reload", async t => {
  const { path, runtime } = fixture(t);
  const document = JSON.stringify({ note: "x".repeat(65520) });
  writeFileSync(path, document);
  assert.equal((await runtime.reload()).kind, "loaded");
  await assert.rejects(runtime.update({ enabled: false }), /64 KiB/);
  assert.equal(readFileSync(path, "utf8"), document);
});

test("invalid or linked settings stay read-only", async t => {
  const { path, runtime } = fixture(t);
  writeFileSync(path, "{");
  assert.equal((await runtime.reload()).kind, "invalid");
  await assert.rejects(runtime.update({ enabled: false }));
  assert.equal(readFileSync(path, "utf8"), "{");
  writeFileSync(path + ".target", "{}");
  rmSync(path);
  symlinkSync(path + ".target", path);
  assert.equal((await runtime.reload()).kind, "invalid");
  await assert.rejects(runtime.update({ enabled: true }));
});

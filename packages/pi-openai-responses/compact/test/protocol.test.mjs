import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCompactionRouteForApi as route } from "../src/model-api.ts";
import {
  collectCompactResponse, collectCompactionSse, prepareRemoteCompactionPayload, rewriteCheckpointMarker,
} from "../src/protocol.ts";
import { checkpointMarker, fallbackSummary, parseCheckpointDetails, projectCheckpointContext, fingerprintMessage } from "../src/checkpoint.ts";
import { responsesCompactUrl } from "../src/remote-compact.ts";
import { compactionFailureDetail } from "../src/compaction-failure.ts";
import { validateContextManagementHistory } from "../src/context-management.ts";

const item = { type: "compaction", encrypted_content: "opaque" };

test("API gating: forced protocol does not enable unrelated providers; custom API needs exact opt-in", () => {
  const options = { enabled: true, protocol: "auto", apiProfiles: { myApi: "codex-responses-v1" } };
  for (const api of ["azure-openai-responses", "openai-responses"]) {
    assert.equal(route(api, options).protocol, "responses-compact");
  }
  assert.equal(route("myApi", options).protocol, "remote-v2");
  assert.equal(route("openai-codex-responses", options).protocol, "remote-v2");
  for (const api of [undefined, "openai-completions", "myapi", "anthropic-messages", "toString"]) {
    assert.equal(route(api, { ...options, protocol: "remote-v2" }).kind, "native");
  }
});

test("unary endpoint preserves Azure query and origin and rejects non-Responses paths", () => {
  const url = "https://example.invalid/openai/deployments/model/responses?api-version=test";
  assert.equal(responsesCompactUrl(url).href, url.replace("responses?", "responses/compact?"));
  assert.throws(() => responsesCompactUrl("https://example.invalid/completions"));
});

test("unary accepts bounded retained input, not assistant work or multiple checkpoints", async () => {
  const user = { role: "user", content: [{ type: "input_text", text: "Goal" }] };
  assert.deepEqual((await collectCompactResponse(Response.json({ output: [user, item] }))).item, item);
  for (const output of [[{ ...user, role: "assistant" }, item], [item, item], [item, user], [{}]]) {
    await assert.rejects(collectCompactResponse(Response.json({ output })));
  }
  await assert.rejects(collectCompactResponse(Response.json({ output: [item] }), { maxBytes: 4 }), /limit/);
});

test("fragmented SSE deduplicates event and terminal copy, rejects gaps, conflicts, truncation and abort", async () => {
  const done = "data: " + JSON.stringify({ type: "response.output_item.done", item }) + "\r\n\r\n";
  const terminal = "data: " + JSON.stringify({ type: "response.completed", response: { output: [item] } }) + "\n\n";
  const collect = (wire, options) => collectCompactionSse(new ReadableStream({
    start(controller) {
      for (const byte of Buffer.from(wire)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }), options);
  assert.deepEqual((await collect(done + terminal)).item, item);
  await assert.rejects(collect(done), /response.completed/);
  await assert.rejects(collect(done + terminal.replace("opaque", "different")), /distinct/);
  await assert.rejects(collect("data: {\n\n"), /malformed/);
  await assert.rejects(collect(done + terminal, { maxBytes: 10 }), /limit/);
  await assert.rejects(collect(terminal, { signal: AbortSignal.abort() }), { name: "AbortError" });
});

test("marker substitution is exact, single-use and non-mutating", () => {
  const marker = { role: "user", content: [{ type: "input_text", text: "marker" }] };
  const payload = { input: [marker] };
  const result = prepareRemoteCompactionPayload(payload, { marker: "marker", replacementHistory: [item] });
  assert.deepEqual(result.input, [item, { type: "compaction_trigger" }]);
  assert.deepEqual(payload.input, [marker]);
  assert.throws(() => prepareRemoteCompactionPayload(result));
  for (const input of [[], [marker, marker], [{ ...marker, role: "assistant" }]]) {
    assert.throws(() => rewriteCheckpointMarker({ input }, "marker", [item]));
  }
});

test("legacy v1/v2 snapshots normalize; edited suffix, unknown format and wrong profile fail closed", () => {
  const tail = { role: "user", content: "retained", timestamp: 2 };
  const summary = { role: "compactionSummary", summary: "original wording", timestamp: 3 };
  const details = {
    kind: "pi-codex-remote-compaction", checkpointId: "checkpoint", provider: "openai-codex",
    api: "openai-codex-responses", modelId: "older-model", createdAt: "2026-01-01",
    replacementHistory: [item], keptMessageFingerprints: [fingerprintMessage(tail)],
  };
  for (const version of [1, 2]) {
    const normalized = parseCheckpointDetails({ ...details, version,
      protocol: version === 1 ? "remote-compaction-v2" : "remote-v2" });
    assert.equal(normalized.version, 3);
    assert.equal(normalized.profile, "codex-responses-v1");
    assert.equal(projectCheckpointContext([summary, tail], normalized, summary.summary).length, 1);
    assert.equal(projectCheckpointContext([summary, { ...tail, content: "edited" }], normalized, summary.summary), undefined);
    assert.equal(parseCheckpointDetails({ ...normalized, profile: "openai-responses-v1" }), undefined);
    assert.equal(parseCheckpointDetails({ ...normalized, version: 4 }), undefined);
  }
});

test("maintenance cannot smuggle calls; error messages redact credentials and controls", () => {
  assert.throws(() => validateContextManagementHistory([item, { type: "function_call" }], { byteBudget: 1024 }));
  const detail = compactionFailureDetail("Denied: sample-value\x1b", ["Bearer sample-value"]);
  assert.doesNotMatch(detail, /sample-value|\x1b/);
});

test("checkpoint recovery names the installable Responses package", () => {
  for (const text of [checkpointMarker("fixture"), fallbackSummary("fixture")]) {
    assert.ok(text.includes("@tahabakhit/pi-openai-responses"));
    assert.ok(!text.includes("@tahabakhit/pi-compact"));
  }
});

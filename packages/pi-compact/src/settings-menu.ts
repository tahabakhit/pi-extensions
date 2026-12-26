import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { resolveCompactionRoute } from "./model-api.ts";
import type { CodexCompactSettingsRuntime } from "./settings.ts";
import { terminalText } from "./terminal.ts";

interface Owner {
  signal: AbortSignal;
  isCurrent(): boolean;
  isPaused(): boolean;
  hasCheckpoint(): boolean;
  canReplayCheckpoint(): boolean;
}

const fields = [
  ["enabled", "Remote compaction and checkpoint replay", [true, false]],
  ["protocol", "Protocol (experimental context-management uses inference quota)", [
    "auto", "remote-v2", "responses-compact", "context-management",
  ]],
  ["checkpointRecovery", "Checkpoint recovery (summarize costs quota and risks lossy fallback)", ["summarize", "cancel"]],
  ["requestTimeoutMs", "Request timeout (ms)", [120000, 300000, 600000]],
  ["maxRetries", "Transport retries", [0, 1, 2]],
  ["replacementTokenBudget", "Replacement text budget (tokens)", [32000, 64000, 96000, 128000]],
  ["notifyOnFallback", "Fallback notifications", [true, false]],
] as const;

export async function showCodexCompactMenu(runtime: CodexCompactSettingsRuntime, ctx: ExtensionCommandContext, owner: Owner) {
  const path = terminalText(runtime.get().path);
  if (ctx.mode === "rpc" && ctx.hasUI) {
    ctx.ui.notify(`Edit Responses compaction settings at ${path}.`, "info");
    return;
  }
  if (ctx.mode !== "tui" || !ctx.hasUI) throw new Error("/codex-compact requires TUI or RPC UI support");

  const { signal } = owner;
  const current = () => !signal.aborted && owner.isCurrent();
  const select = (title: string, options: string[]) => ctx.ui.select(title, options, { signal });
  while (current()) {
    const { settings, issue, kind } = runtime.get();
    const route = resolveCompactionRoute(ctx.model, settings);
    const title = [
      ctx.model ? terminalText(`${ctx.model.provider}/${ctx.model.id}`) : "No model",
      `Protocol: ${settings.protocol} → ${route.kind === "native" ? terminalText(route.reason) : route.protocol}`,
      owner.isPaused() && `OAuth paused until reload. Fallback: ${owner.hasCheckpoint() ? settings.checkpointRecovery : "native"}`,
      owner.hasCheckpoint() && !owner.canReplayCheckpoint() && "Cannot replay checkpoint on this route.",
    ].filter(Boolean).join("\n");
    const action = await select(title, ["Compact now", "Settings", "Close"]);
    if (!current() || !action || action === "Close") return;
    if (action === "Compact now") {
      ctx.compact({
        onError(error) {
          if (current()) ctx.ui.notify(`Compaction failed: ${terminalText(error.message)}`, "error");
        },
      });
      return;
    }
    if (kind === "invalid") {
      ctx.ui.notify(`Using defaults. Repair ${path} and /reload: ${terminalText(issue ?? "invalid settings")}`, "warning");
      continue;
    }
    while (current()) {
      const labels = fields.map(([key, label]) => `${label}: ${runtime.get().settings[key]}`);
      const choice = await select(path, [...labels, "Back"]);
      const field = fields[labels.indexOf(choice ?? "")];
      if (!current() || !field) break;
      const [key, label, values] = field;
      const picked = await select(label, values.map(String));
      const value = values.find(option => String(option) === picked);
      if (!current() || value === undefined) continue;
      try {
        await runtime.update({ [key]: value }, signal);
        if (current()) ctx.ui.notify("Responses compaction settings saved.", "info");
      } catch (error) {
        if (current()) ctx.ui.notify(`Cannot save ${path}: ${terminalText(String(error))}`, "error");
      }
    }
  }
}

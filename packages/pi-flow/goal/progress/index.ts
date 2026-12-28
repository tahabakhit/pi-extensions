import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  NESTED_SNAPSHOT, TOOL_NAME, ProgressParameters, prepareProgressArguments, validateProgressArguments,
  PROGRESS_DETAILS_VERSION, PROGRESS_RESTORED_BOUNDARY_ENTRY_TYPE, PROGRESS_RESTORED_BOUNDARY_VERSION,
  reconstructProgress, reconstructRestoredProgressBoundary, reconcileProgressContext,
  leadingSummaryEpoch, progressBoundaryContent, type ProgressStep,
} from "./state.ts";
import { clean, defaults, settings } from "./settings.ts";
import { View } from "./view.ts";
import { menu } from "./menu.ts";

export default function progress(pi: ExtensionAPI) {
  let owner: ExtensionContext["sessionManager"] | undefined;
  let steps: ProgressStep[] = [];
  let boundary: ReturnType<typeof reconstructRestoredProgressBoundary>;
  let view: View;
  let dialog: AbortController | undefined;
  let failed = false;

  function restore(ctx: ExtensionContext, start: boolean) {
    dialog?.abort();
    dialog = undefined;
    let config = start ? defaults : view.config;
    view?.clear();
    owner = ctx.sessionManager;
    const branch = owner.getBranch();
    steps = reconstructProgress(branch);
    boundary = reconstructRestoredProgressBoundary(branch);
    failed = false;
    if (start && ctx.hasUI) {
      ctx.ui.setWidget("progress", undefined);
      const warn = (message: string) => ctx.ui.notify(clean(message), "warning");
      try { config = settings(ctx.ui.theme, warn); }
      catch (error) { warn("Invalid pi-progress.json; using defaults. " + error); }
    }
    view = new View(ctx, config);
    view.replace([], steps, start ? "start" : "tree");
  }

  pi.on("session_start", (_, ctx) => restore(ctx, true));
  pi.on("session_tree", (_, ctx) => {
    if (ctx.sessionManager === owner) restore(ctx, false);
  });
  pi.on("session_shutdown", (_, ctx) => {
    if (ctx.sessionManager !== owner) return;
    owner = undefined;
    dialog?.abort();
    view.clear();
  });

  // Codemode records bounded arguments, not result details, on its parent.
  pi.on("tool_execution_end", (event, ctx) => {
    if (ctx.sessionManager === owner && event.parentToolCallId && event.toolName === TOOL_NAME && !event.isError)
      pi.appendEntry(NESTED_SNAPSHOT, event.result.details);
  });

  pi.on("session_before_compact", (event, ctx) => {
    if (ctx.sessionManager === owner) view.setMaintenance(event.reason === "manual");
  });
  pi.on("session_before_tree", (_, ctx) => {
    if (ctx.sessionManager === owner) view.setMaintenance(true);
  });
  pi.on("before_agent_start", (_, ctx) => {
    if (ctx.sessionManager === owner) view.setMaintenance(false);
  });
  pi.on("agent_start", (_, ctx) => {
    if (ctx.sessionManager === owner) view.setMaintenance(false);
  });
  pi.on("message_start", ({ message }, ctx) => {
    if (ctx.sessionManager === owner && message.role === "user") view.message();
  });
  pi.on("message_end", ({ message }, ctx) => {
    if (ctx.sessionManager === owner && message.role === "assistant")
      failed = message.stopReason === "aborted" || message.stopReason === "error";
  });
  pi.on("agent_settled", ({ aborted }, ctx) => {
    if (ctx.sessionManager !== owner) return;
    view.settled(!aborted && !failed);
    failed = false;
  });

  // A boundary is a frozen prompt prefix, not a mirror of later tool calls.
  pi.on("context", (event, ctx) => {
    if (ctx.sessionManager !== owner) return;
    const summaryEpoch = leadingSummaryEpoch(event.messages);
    if (summaryEpoch !== boundary?.summaryEpoch) boundary = undefined;
    const messages = reconcileProgressContext(event.messages, steps, boundary?.content);
    if (summaryEpoch && !boundary) {
      const content = progressBoundaryContent(messages);
      if (content !== undefined) {
        boundary = { summaryEpoch, content };
        pi.appendEntry(PROGRESS_RESTORED_BOUNDARY_ENTRY_TYPE, {
          version: PROGRESS_RESTORED_BOUNDARY_VERSION, ...boundary,
        });
      }
    }
    if (messages !== event.messages) return { messages };
  });

  // Preserve the model-visible contract of @narumitw/pi-progress 0.8.8 (MIT).
  pi.registerTool({
    name: TOOL_NAME,
    label: "Progress",
    description:
      "Replace the current session progress state with the complete supplied steps using update_progress. Keep at most one step in_progress; send an empty steps array only to intentionally clear the state.",
    promptSnippet: "Show users what has been done, what is happening now, and what is planned next",
    promptGuidelines: [
      "Use update_progress for multi-step work when meaningful progress changes; skip simple tasks and avoid redundant updates.",
      "Report actual progress. Use blocked when work depends on an external action or condition, include what is needed to continue in the step text, and do not mark blocked work completed.",
      "Progress reporting does not prescribe the workflow or require tool calls before work or replies.",
    ],
    parameters: ProgressParameters,
    prepareArguments: prepareProgressArguments,
    executionMode: "sequential",
    async execute(_id, args, signal, _update, ctx) {
      signal?.throwIfAborted();
      if (ctx.sessionManager !== owner) throw Error("Progress session changed; retry in the current session.");
      const next = validateProgressArguments(args).steps;
      view.replace(steps, next, "update");
      steps = next;
      const count = (status: ProgressStep["status"]) => steps.filter(s => s.status === status).length;
      const blocked = count("blocked");
      const parts = [count("completed") + " of " + steps.length + " complete",
        count("in_progress") && "1 in progress", blocked && blocked + " blocked"];
      const text = steps.length ? "Progress updated: " + parts.filter(Boolean).join("; ") + "." : "Progress cleared.";
      return { content: [{ type: "text", text }], details: { version: PROGRESS_DETAILS_VERSION, steps: structuredClone(steps) } };
    },
  });

  pi.registerCommand("progress", {
    description: "Manage the progress widget",
    getArgumentCompletions(prefix) {
      return ["clear", "settings"].filter(value => value.startsWith(prefix)).map(value => ({ value, label: value }));
    },
    async handler(args, ctx) {
      if (!ctx.hasUI) throw Error("/progress requires TUI or RPC mode.");
      if (dialog || ctx.sessionManager !== owner) return;
      const current = new AbortController();
      dialog = current;
      try { await menu(ctx, args.trim(), view, current.signal); }
      finally { if (current === dialog) dialog = undefined; }
    },
  });
  return () => {
    if (!steps.length) return 'No checklist.';
    const done = steps.filter(s => s.status === 'completed').length;
    const pending = steps.filter(s => s.status === 'blocked' || s.status === 'in_progress');
    return ['Checklist: ' + done + '/' + steps.length, ...pending.map(s => s.status + ': ' + clean(s.text))].join('\n');
  };
}

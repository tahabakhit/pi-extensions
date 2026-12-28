import type { ExtensionContext, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { allProgressCompleted, type ProgressStep } from "./state.ts";
import { clean, type Settings } from "./settings.ts";

type Mode = "default" | "detailed" | "compact" | "hidden";
type Item = { step: ProgressStep; view?: "compact" | "expand" | "remove" };
const priority = { in_progress: 0, blocked: 1, pending: 2, completed: 3 };

export class View {
  items = new Map<string, Item>();
  mode: Mode = "default";
  pinned = false;
  folded = false;
  auto: "manual" | "message" | "settled" = "manual";
  private skipCycle = false;
  private consumed = false;
  private maintenance = false;
  private hidden = false;
  private retained = false;
  private timer?: ReturnType<typeof setTimeout>;
  private redraw?: () => void;
  private mounted = false;
  private ctx: ExtensionContext;
  config: Settings;

  constructor(ctx: ExtensionContext, config: Settings) {
    this.ctx = ctx;
    this.config = config;
  }

  replace(before: ProgressStep[], steps: ProgressStep[], reason: "update" | "start" | "tree") {
    const changed = JSON.stringify(before) !== JSON.stringify(steps);
    if (changed && this.auto !== "manual") this.arm(this.auto);
    const occurrences = new Map<string, number>();
    const next = new Map<string, Item>();
    for (const step of steps) {
      const n = occurrences.get(step.text) ?? 0;
      occurrences.set(step.text, n + 1);
      const key = n + ":" + step.text;
      const item = this.items.get(key) ?? { step };
      item.step = step;
      next.set(key, item);
    }
    this.items = next;
    const done = allProgressCompleted(steps);
    this.hidden = reason === "start" && done;
    if (changed) this.stopTimer();
    this.retained = done && reason === "update" && (this.retained || !allProgressCompleted(before));
    this.draw();
  }

  arm(rule: View["auto"]) {
    this.auto = rule;
    this.skipCycle = !this.maintenance && !this.ctx.isIdle();
    this.consumed = false;
  }

  // Manual compaction/tree summaries can make isIdle() false without an agent run.
  setMaintenance(value: boolean) {
    this.maintenance = value;
    if (value) this.settled(false);
  }

  message() {
    this.consumed = true;
    if (this.auto === "message") this.compact();
  }

  settled(success: boolean) {
    if (this.auto === "settled" && success && !this.skipCycle && this.consumed) this.compact();
    this.consumed = this.skipCycle = false;
  }

  private compact() {
    if (this.pinned || this.hidden || !this.config.enabled || this.mode === "hidden" ||
        !this.items.size || [...this.items.values()].some(i => i.step.status === "blocked")) return;
    this.show("compact");
  }

  show(mode: Mode) {
    this.mode = mode;
    this.auto = "manual";
    this.folded = this.hidden = false;
    this.retained = allProgressCompleted([...this.items.values()].map(i => i.step));
    this.stopTimer();
    this.draw();
  }

  private stopTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  clear() {
    this.hidden = true;
    this.retained = false;
    this.draw();
  }

  draw() {
    const { ui, mode, hasUI } = this.ctx;
    if (!hasUI || (mode !== "tui" && mode !== "rpc")) return;
    if (this.hidden || this.mode === "hidden" || !this.config.enabled ||
        ![...this.items.values()].some(item => item.view !== "remove")) {
      this.stopTimer();
      if (this.mounted) ui.setWidget("progress", undefined);
      this.mounted = false;
      this.redraw = undefined;
      return;
    }
    if (this.pinned || !this.retained) this.stopTimer();
    else if (!this.timer) {
      this.timer = setTimeout(() => this.clear(), 3000);
      this.timer.unref?.();
    }

    if (mode === "rpc") ui.setWidget("progress", this.lines(80, 36));
    else if (this.mounted) this.redraw?.();
    else ui.setWidget("progress", (tui, theme) => {
      this.redraw = () => tui.requestRender();
      return {
        render: width => this.lines(width, tui.terminal.rows, theme),
        invalidate() {},
        dispose: () => {
          this.mounted = false;
          this.redraw = undefined;
        },
        handleMouse: event => {
          if (event.type !== "click" || event.button !== "left") return;
          this.folded = !this.folded;
          return { handled: true, focus: false, render: true };
        },
      };
    });
    this.mounted = true;
  }

  lines(width: number, rows: number, theme?: Theme) {
    if (width < 1 || rows < 1) return [];
    const budget = Math.min(rows, 12, Math.max(4, Math.floor(rows / 3)));
    const { blockedStyle, showCompleted, showProgress, displayMode, maxVisibleItems } = this.config;
    const fg = (role: ThemeColor, s: string) => theme?.fg(role, s) ?? s;
    const all = [...this.items.values()];
    const visible = all.filter(i => i.view !== "remove");
    const count = (s: ProgressStep["status"]) => all.filter(i => i.step.status === s).length;
    const blocked = count("blocked");
    const compact = this.folded || this.mode === "compact" || (this.mode === "default" && this.retained);
    const cap = Math.min(maxVisibleItems ?? 50, budget - (theme ? 1 : 2));
    const candidates = visible.filter(i => showCompleted || i.step.status !== "completed" || i.view === "expand");
    const collapsed = this.mode === "default" && (displayMode === "collapsed" ||
      (displayMode === "adaptive" && candidates.length > cap));
    if (collapsed || candidates.length > cap) candidates.sort((a,b) => priority[a.step.status] - priority[b.step.status]);
    const eligible = collapsed ? candidates.filter(i => i.step.status !== "completed") : candidates;
    const chosen = compact ? [] : eligible.slice(0, cap);
    const body: string[] = [];
    for (const [index, { step, view }] of chosen.entries()) {
      const label = clean(step.text) || "(text hidden after sanitization)";
      const icon = { pending: "○", in_progress: "▶", completed: "✓", blocked: blockedStyle.icon }[step.status];
      const role = ({ pending: "text", in_progress: "accent", completed: "muted", blocked: blockedStyle.color } as const)[step.status];
      const available = budget - body.length - chosen.length + index - (theme ? 0 : 1);
      const wrap = view === "expand" || (!collapsed && view !== "compact");
      const parts = wrap && width > 2 ? wrapTextWithAnsi(label, width - 2) : [label];
      for (const [n, part] of parts.slice(0, available).entries()) {
        const more = n === available - 1 && parts.length > available;
        let line = truncateToWidth((n ? "  " : icon + " ") + part + (more ? "…" : ""), width, "…");
        if (theme && step.status === "in_progress") line = theme.bold(line);
        if (theme && step.status === "completed") line = theme.strikethrough(line);
        body.push(fg(role, line));
      }
    }
    const removed = all.length - visible.length;
    const hidden = compact ? 0 : visible.length - chosen.length;
    const summary = this.retained && this.mode === "default"
      ? "Progress · ✓ " + all.length + "/" + all.length + " steps completed"
      : ["Progress", blocked && blockedStyle.icon + " " + blocked + " blocked",
      (showProgress || compact) && count("completed") + "/" + all.length + " complete",
      compact && count("in_progress") && "1 active", removed && removed + " removed",
      hidden && hidden + " hidden"].filter(Boolean).join(" · ");
    const title = truncateToWidth((theme ? "─ " : "") + summary, width, "…");
    const divider = theme ? fg("muted", title + "─".repeat(Math.max(0, width - visibleWidth(title)))) : title;
    return theme ? [divider, ...body] : ["─".repeat(width), divider, ...body];
  }
}

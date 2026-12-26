import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { clean, settings, settingsPath, type Settings } from "./settings.ts";
import type { View } from "./view.ts";

export async function menu(ctx: ExtensionCommandContext, route: string, view: View, signal: AbortSignal) {
  const { ui } = ctx;
  async function select(title: string, options: string[]) {
    const answer = await ui.select(title, options, { signal });
    if (!answer || signal.aborted) return -1;
    return options.indexOf(answer);
  }

  async function preferences() {
    if (ctx.mode !== "tui") {
      ui.notify(clean("Edit " + settingsPath() + " then /reload."), "info");
      return true;
    }
    const keys = ["enabled", "displayMode", "showCompleted", "maxVisibleItems", "showProgress"] as const;
    while (!signal.aborted) {
      const rows = keys.map(k => k + ": " + (view.config[k] ?? "no limit"));
      const choice = await select("Progress settings", [...rows, "Back"]);
      if (choice < 0) return false;
      const key = keys[choice];
      if (!key) return true;
      let patch: Partial<Settings>;
      if (key === "maxVisibleItems") {
        const input = await ui.input("Maximum items (1–50, blank for no limit)", "", { signal });
        if (signal.aborted || input === undefined) return false;
        const value = input.trim();
        if (value && !/^(?:[1-9]|[1-4][0-9]|50)$/.test(value)) {
          ui.notify("Enter a whole number from 1 to 50 or leave blank.", "warning");
          continue;
        }
        patch = { maxVisibleItems: value ? Number(value) : null };
      } else if (key === "displayMode") {
        const modes = ["adaptive", "expanded", "collapsed"] as const;
        const n = await select("Display mode", [...modes, "Back"]);
        if (n < 0) return false;
        if (!modes[n]) continue;
        patch = { displayMode: modes[n] };
      } else patch = { [key]: !view.config[key] };
      try {
        view.config = settings(ui.theme, undefined, patch);
        view.draw();
      } catch (error) {
        ui.notify(clean("Cannot save pi-progress.json; check the file. " + error), "error");
      }
    }
    return false;
  }

  function clear() {
    view.clear();
    ui.notify("Progress widget cleared. Saved progress is unchanged.", "info");
  }

  if (route === "settings") { await preferences(); return; }
  if (route === "clear") return clear();
  if (route) return ui.notify("Usage: /progress | /progress clear | /progress settings", "warning");

  while (!signal.aborted) {
    const status = [view.items.size + " steps", view.mode, view.pinned ? "pinned" : "unpinned",
      "auto: " + view.auto, view.config.enabled ? "enabled" : "disabled"].join(" · ");
    const choice = await select("Progress · " + status,
      ["Widget view", "Task items", "Settings", "Status", "Help", "Clear widget", "Close"]);
    if (choice === 0) {
      const n = await select("Widget view", ["Show default view", "Show detailed view", "Show compact view",
        view.mode === "hidden" ? "Show widget" : "Hide widget", view.pinned ? "Unpin widget" : "Pin widget",
        "Automatic compaction", "Back"]);
      if (n < 0) return;
      if (n < 4) view.show((["default", "detailed", "compact", view.mode === "hidden" ? "default" : "hidden"] as const)[n]);
      if (n === 4) {
        view.pinned = !view.pinned;
        view.draw();
      }
      if (n === 5) {
        const rule = await select("Automatic compaction", ["Manual only", "Next consumed user message",
          "Next eligible future user cycle settled", "Back"]);
        if (rule < 0) return;
        if (rule < 3) view.arm((["manual", "message", "settled"] as const)[rule]);
      }
    } else if (choice === 1) {
      const items = [...view.items.entries()].filter(([, item]) => item.view !== "remove");
      const labels = items.map(([, item], i) => (i + 1) + ". " + truncateToWidth(clean(item.step.text), 72));
      const n = await select("Task items", [...labels, "Back"]);
      if (n < 0) return;
      if (!items[n]) continue;
      const [key, item] = items[n];
      const action = await select(labels[n], ["Compact item", "Expand item", "Remove item from display", "Back"]);
      if (action < 0) return;
      if (action < 3 && view.items.get(key) === item) {
        item.view = (["compact", "expand", "remove"] as const)[action];
        view.draw();
      }
    } else if (choice === 2) {
      if (!await preferences()) return;
    } else if (choice === 3 || choice === 4) {
      const title = choice === 3 ? status + "\n" + view.lines(80, 36).join("\n") :
        "Clear hides until the next update. Hide persists across updates. Pin pauses expiry and automatic compaction. Display choices never edit saved steps.";
      if (await select(title, ["Back"]) < 0) return;
    } else if (choice === 5) return clear();
    else return;
  }
}

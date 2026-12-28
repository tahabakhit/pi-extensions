# Progress in @tahabakhit/pi-flow

A local progress list for Pi 1.10. Load Goal for both commands or the file below for progress alone. No build step, Kit dependency, credentials, subprocess or service.
The extension uses the host's Pi and TypeBox peers.

## Use and migration

The Git install includes Progress in [Flow](../README.md). For development
only, test Progress alone from the repository root with a clean Pi home:

```text
pi --offline --no-extensions -e ./packages/pi-flow/goal/progress/index.ts
```

Replace the previous package **in the same scope**, then start a fresh Pi
session. Remove the old standalone Progress extension. Never enable this and `@narumitw/pi-progress` or `pi-todo` together.
Existing sessions and `pi-progress.json` need no rewrite. Copy preferences
from `pi-todo.json` manually if needed. To roll back, switch back to the
previous package alone. It can read direct v5 results but not the new
nested-call snapshots. Pre-v5 releases may miss all new work.

The progress tool, `update_progress`, replaces the full list:

```json
{
  "steps": [
    { "text": "Inspect inputs", "status": "completed" },
    { "text": "Check output", "status": "in_progress" },
    { "text": "Publish — needs approval", "status": "blocked" },
    { "text": "Verify release", "status": "pending" }
  ]
}
```

Up to 50 steps, 503 graphemes per nonblank label, at most one active step.
Use `{"steps":[]}` to **clear saved progress**. Keep secrets out of labels:
Pi stores raw text in the session. This is a display tool, not a scheduler,
permission check or requirement to call a tool before replying.

- **/progress** opens the menu. Choose default, detailed, compact or hidden;
  pin to pause expiry and automatic compaction. Compact, expand or remove a
  row without changing the task. Status and Help are read-only. No shortcuts.
- **/progress clear** only dismisses the widget until the next update or
  navigation. Hide instead to keep it hidden across updates. Click in a
  fullscreen widget to fold/unfold it without hiding the divider.
- **/progress settings** edits display preferences in TUI; RPC reports the
  file path. Print and JSON support the tool without interactive commands.
- Optional one-shot compaction triggers on the next consumed user message
  or a future successful user cycle settling. Neither changes saved steps.
  Manual views cancel the trigger. Pins, blocked work and disabled display
  prevent automatic compaction. Session or branch changes reset local choices.

## Settings

Defaults for `<Pi agent directory>/pi-progress.json`:

```json
{
  "enabled": true,
  "displayMode": "adaptive",
  "showCompleted": true,
  "maxVisibleItems": null,
  "showProgress": true,
  "blockedStyle": { "icon": "⚠", "color": "warning" }
}
```

Modes: `adaptive`, `expanded`, `collapsed`. The cap is null or 1–50.
Edit the single-cell blocked icon and foreground theme role in the file.
Reload after manual edits. Top-level fields override legacy `widget` fields.
Invalid display settings use defaults; invalid style fields fall back
individually. Load never writes. A TUI change rereads the latest document,
preserves unknown keys and mode bits, and replaces it by rename. Only regular
files up to 64 KiB; repair invalid files before saving. Separate processes
do not coordinate writes.

## License and provenance

MIT, see [LICENSE](../LICENSE). The session codec, validation and context logic
in `progress/state.ts` adapt `src/progress-state.ts` from
[@narumitw/pi-progress](https://github.com/narumiruna/pi-extensions/tree/main/packages/pi-progress)
0.8.8, copyright 2026 narumiruna, to keep historical wire and prompt
boundaries compatible. The tool declaration retains that release's wording.
The factory, native presentation, settings, menu and tests are maintained
here without importing or bundling the upstream package or its UI kit.

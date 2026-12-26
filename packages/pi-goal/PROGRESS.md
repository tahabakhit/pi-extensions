# Progress in @tahabakhit/pi-goal

A local progress list for Pi 1.10. Load Goal for both commands or the file below for progress alone. No build step, Kit dependency, credentials, subprocess or service.
The extension uses the host's Pi and TypeBox peers.

## Use and migration

With a clean Pi home, from the repository root:

```text
pi --offline --no-extensions -e ./packages/pi-goal/progress/index.ts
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

## Comparison inventory

Source for **each row**: installed `@narumitw/pi-progress@0.8.8` (README,
changelog, source and installed entrypoint). The roadmap recorded 0.8.7;
0.8.8 lists Kit dependency changes. Owner for all rows:
`@tahabakhit/pi-progress`, with implementation file below.
Test labels refer to `test/host.test.mjs`. “Owned” means a separate
implementation-specific check, not an upstream comparison.

| Observed feature | Decision and reason | Owner file / check |
| --- | --- | --- |
| One strict-shaped tool, guidance, no legacy aliases | Preserve model-facing wording and schema to avoid prompt churn. Serialize updates for predictable replacement. | index.ts / print, JSON, RPC |
| Nonblank labels, count and active limits, old reasons | Preserve rejection before mutation; merge valid blocked reasons, drop redundant nonblocked ones. | state.ts / print, JSON, RPC |
| Successful v5 details, empty snapshot clears | Preserve direct result shape and concise model text for all modes. | index.ts / disk resume, RPC |
| Successful Todo v1–3 and Progress v4–5 only | Preserve tool/version pairing, reject malformed or errored history. No rewriting. | state.ts / session branch |
| Session start, resume, fork, reload and tree navigation | Preserve active-branch reconstruction, reset display choices. Hide completed work at startup, allow tree inspection. | index.ts / disk resume, session branch, owned reload |
| Nested callbacks lack standalone result details in Pi 1.10 | Improve: save successful nested results including clears at tool_execution_end in private pi-progress-nested entries. Avoid inference from truncated parent arguments. | index.ts, state.ts / owned Codemode |
| Context after leading compaction or branch summaries | Preserve hidden progress-status only when needed; keep established v4/Todo or v5 prefix stable for that summary epoch via restored boundary entries. | state.ts / old boundary, disk resume |
| TUI named divider above editor; compact counts and attention priority | Preserve row budget (one third of height, 4–12, capped by height). Replace Kit layout with native wrapping and an aggregate hidden count, reserving space for active and blocked work. | view.ts / TUI, settings |
| Click disclosure, stable component and resize | Preserve local fold across updates, reset on explicit show or navigation. Sanitize terminal and bidi controls only for display. | view.ts / TUI |
| RPC 80×36 snapshot, print and JSON without widgets | Preserve mode boundaries. Plain RPC lines instead of terminal styling for portable clients. | view.ts / RPC, print, JSON |
| Three-second completion retention | Preserve expiry, identical-update deadline, replacement and shutdown cancellation; pin pauses expiry. | view.ts / completion, owned menu |
| Menu, Help, Status, clear, settings, argument completion; no shortcut | Preserve routes and transient clear vs sticky hide. Replace Kit screens with Pi select/input for shared RPC/TUI dialogs. Reject trailing arguments. | menu.ts / RPC, owned menu |
| Per-step display choices | Preserve raw text plus duplicate occurrence across status changes; forget missing identities. | view.ts / owned menu |
| Opt-in compact on user message or eligible settled cycle | Preserve message_start, final assistant outcome and agent_settled, not submission or agent_end. Rearm on changed content. Use Pi idle state and maintenance hooks instead of Kit cycle tracking. | index.ts, view.ts / owned menu |
| Saved preferences and style | Preserve file, defaults, precedence, size limit and warnings. Replace async Kit editor with native prompts and bounded synchronous read/rename to keep a save in one event-loop turn. | settings.ts / settings, owned dialogs |
| Cancellation, invalid input, shutdown | Preserve abort check, session ownership, dialog cancellation and timer cleanup. | index.ts / old boundary, validation, reload |

## Offline verification

From this package with the host peers installed:

```text
npm test
PROGRESS_COMPARE_PATH=/absolute/path/to/installed/upstream/pi-progress node --test test/progress.test.mjs
```

The second invocation loads **only** the reference package, in another
temporary home, and skips owned-only checks. Tests use Pi's actual resource
loader, SDK session, extension runner, nested execution, session files and
reload. Inputs and UI callbacks are synthetic; no provider or live configuration.

Differences still requiring review: native dialogs do not reproduce Kit's
framing, key handling or exact menu layout. Invalid numeric input returns to
the settings list. Line wrapping and summary wording can differ. Physical
fullscreen terminals, client-specific RPC dialogs, concurrent writers,
provider retries overlapping manual maintenance, and live fork switching
have not been tested end to end. The tests do not certify parity with 0.8.7.

## License and provenance

MIT, see [LICENSE](LICENSE). The session codec, validation and context logic
in `state.ts` adapt `src/progress-state.ts` from
[@narumitw/pi-progress](https://github.com/narumiruna/pi-extensions/tree/main/packages/pi-progress)
0.8.8, copyright 2026 narumiruna, to keep historical wire and prompt
boundaries compatible. The tool declaration retains that release's wording.
The factory, native presentation, settings, menu and tests are maintained
here without importing or bundling the upstream package or its UI kit.

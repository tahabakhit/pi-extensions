# Btw in @tahabakhit/pi-flow

Ask a side question without steering Pi, running tools or writing to the
main conversation. Interactive TUI only. Requires Pi 1.10 or later and its matching pi-ai and pi-tui peers. No build or service needed.

- `/btw Why this approach?` starts a **new** thread. Even `/btw settings`
  is a question. Bare `/btw` opens a searchable manager: current context,
  branch endpoint, resume or settings. Type to filter; arrows select; Enter
  accepts; Esc backs out. Only one workspace can open at a time.
- The selected model provider receives the question, bounded background
  and previous successful side exchanges, **not** the main draft. This can
  include private text and tool arguments. Check provider choice before
  asking. The current Pi model and reasoning level are the defaults. A
  missing saved model warns and falls back to the main model; a failed
  request does not retry with another provider. These calls can cost money.
  The footer shows the latest successful token total when reported. No
  session usage entry is appended, so Pi's parent totals exclude these calls.
- Use the native editor to follow up, including while waiting. Queued
  questions run serially. Ctrl+C closes, cancels the side request and drops
  unsent work. Esc also closes the composer. Resume retains completed turns,
  errors and confirmed updates in memory only. Session teardown (including
  new, resume, fork and reload) or process exit discards everything.
- PgUp/PgDn or wheel scroll, Ctrl+End or click the header for latest.
  Reading older rows stays anchored when a queued answer arrives.
  Ctrl+F filters exchanges by literal text. Up/Down cycle through matching
  rows, Enter goes to the next one and Esc clears search. The counter counts
  matching display rows, not occurrences. Searches can span a soft wrap.
  Drag across visible transcript cells to copy where Pi dispatches mouse
  events. Copy preserves real line breaks and spaces omitted by word wrap;
  selecting either half of a wide character includes it. The cleaned transcript
  uses LF line endings and expands tabs to two spaces. Reflow clears stale
  selections. Pi's message-copy binding
  copies the selection or most recent answer. Clipboard support is host dependent.
- While idle, F9 (fallback F10/F11) previews finalized main updates.
  Enter confirms the displayed snapshot; only the **next question** sends
  it. Imports may include standalone tool results. There is no automatic sync.
  Repeated imports and follow-ups can exceed the provider's context limit.
- Ctrl+R previews successful Q&A for the main editor: latest, suffix,
  inclusive line range or all. Confirm to load, append or explicitly replace
  a draft. Nothing is submitted. Concurrent draft changes cancel the write.

## Installation and settings

BTW is part of [Flow](../README.md). When migrating, disable the old package in
Pi settings; never load both implementations together. Start a
fresh session. No thread migration or settings conversion is performed.
Back up any existing settings first: both packages use
`$PI_CODING_AGENT_DIR/pi-btw.json` (normally `~/.pi/agent/pi-btw.json`).
No new environment variables. The file is optional and read on invocation.
Example (not the defaults):

```json
{
  "model": "provider/model-id",
  "thinkingLevel": "low",
  "rememberThinkingLevelChanges": false,
  "fullscreenCopyOnSelect": false,
  "layout": "floating",
  "keybindings": {
    "switchPane": "f6",
    "moveResizeWindow": "f10",
    "minimizeWindow": "f4"
  }
}
```

Omit model and thinking level for main defaults. Fixed choices are off,
minimal, low, medium, high, xhigh, max, clamped by Pi. Pi's thinking-cycle
binding changes future requests locally. Remembering fixed changes and
automatic copy default on. Layout defaults to fullscreen. Left/right panes
(`left-pane`, `right-pane`) overlay the live main view; drag the inner edge
to change `sidePaneRatio` (0.2–0.8, default 0.5). Under 80 columns only BTW
is shown. In floating layout, use title controls, drag title to move and
bottom/right to resize, F5 to maximize/restore. Movement saves
`floatingWindowPosition` (col, row) on normal close with Esc or ×, not on
cancellation. The optional adjustment key toggles arrows to move,
Shift+arrows to resize. The three example bindings default unbound.
Use the switch key for main focus; while there, normal Pi input applies.

Settings offers F1–F12 overrides and reset for those actions plus
`exit`, `cycleThinkingLevel`, `bringToMain`, `importMainUpdates`. JSON also
accepts lowercase ctrl/alt plus a single letter or digit and escape.
Avoid conflicting keys. Ctrl+C always closes when BTW has focus.
Changes apply on opening the composer. Saves re-read and atomically rename
a same-directory file, preserving unknown fields. Invalid UTF-8, oversize
(>64 KiB), malformed or unsafe files block writes. No cross-process lock.

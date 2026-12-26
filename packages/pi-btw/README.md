# @tahabakhit/pi-btw 0.1.0

Ask a side question without steering Pi, running tools or writing to the
main conversation. Interactive TUI only. Requires Pi 1.10.x (tested with
1.10.0) and its matching pi-ai and pi-tui peers. No build or service needed.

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

From a checkout with the peers installed, run `pi -e ./packages/pi-btw`
in an isolated Pi home. When migrating, first disable the old package in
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

## Inventory and migration decisions

Source for **every row**: installed `@narumitw/pi-btw` **0.67.1** (MIT,
README, workflow and alignment guides, and source; roadmap baseline 0.67.0).
Owner for every row: **@tahabakhit/pi-btw**. Independent implementation;
no upstream code or bundled renderer. Comparison IDs below name offline
tests or an explicit open manual check. Deviations are for review, not a
claim of full parity.

| Upstream feature / behavior | Decision and rationale | Check |
|---|---|---|
| Quick command including literal settings | Preserve new thread per invocation | C, H |
| Bare command, searchable manager | Preserve current/tree/resume/settings | Q, S |
| TUI-only, unavailable model | Preserve refusal without parent effects | C |
| Single workspace, lazy startup | Preserve instance guard and lazy UI import | H |
| Main branch or arbitrary tree endpoint | Replace native tree with searchable entry list; read-only avoids label mutations and navigation | B; manual tree UX |
| Tree copy and Shift+L label mutation | Omit dedicated actions to keep parent read-only | manual |
| Initial last 40k characters of user/assistant text and embedded tool blocks | Preserve bounded snapshot; exclude hidden reasoning, images and standalone results | B |
| Current model, credentials, request routing | Preserve Pi registry, independent thread ID and OpenCode headers; no stored credentials | C, H; live auth open |
| Scoped model picker, explicit out-of-scope override and fallback | Preserve scope for picker, resolve saved choice against all available models | S; manual scope |
| Reasoning and remembered fixed-level cycle | Preserve local clamping and resume; never change main model or level | H; manual cycle |
| Tool-free nonstreaming completion | Preserve; no tool registration, model prompt hooks or main queue | C, H |
| Provider errors, empty text and cancellation | Improve: constant diagnostics instead of leaking raw errors, ignore late responses | E, Q, L |
| Session lifetime and resume ordering | Replace update hooks with on-demand reads and shutdown cleanup; latest activity first, errors retained | Q, L |
| Serial steering and pending preview | Preserve FIFO including after failed asks | Q |
| Explicit incremental import and preview | Preserve cursor validation, 8k block/40k snapshot limits, deferred and incomplete batch guards | I, B |
| Live new-update hint | Omit polling in render; check at import time | I |
| Bring latest, suffix, range, all | Preserve successful exchanges only; line endpoints replace grapheme picker; preview even latest for safety | H, I; manual range |
| Draft append, replace confirmation and race check | Preserve without submission | H, I |
| Pi editor, progress border and footer | Preserve editor and semantic colors, replace spinner with working status and token count | H, Q |
| Markdown, Mermaid and links | Replace with width-safe selectable source; no diagram dependency or active links | E, H; manual diagrams |
| Search, scroll and jump | Filter exchanges, cycle matching rows and keep the viewport anchored on incoming answers; retain wheel, paging and clickable jump | Q; manual mouse |
| Selection and copy | Map visible cells to cleaned transcript text before Pi clipboard transfer; no scroll-drag beyond viewport | P; physical clipboard open |
| Fullscreen | Replace second renderer with public full-size overlay, avoiding terminal handoff and private host internals | H |
| Live split view and focus | Replace private native reflow with partial overlay; underlying Pi remains full width, may be obscured | G; manual focus |
| Split drag, width and collapse | Preserve ratio, rollback on save failure, collapse below 80 columns | G; manual resize |
| Floating placement, zoom, minimize and move/resize | Preserve via public overlay geometry; bottom/right resize rather than every edge, arrows not WASD | C, G; manual mouse |
| Shortcut editing and conflict detection | Replace arbitrary key-name editor with F-key picker and limited JSON syntax; duplicate checks, not full Pi conflict analysis | P; manual conflicts |
| Paste isolation and permanent Ctrl+C | Preserve explicit paste handling and cancellation | P, Q |
| Persistent settings, invalid files and reset | Preserve optional file and small synchronous atomic updates; no side transcripts on disk | S, P, G |

## Verification

Run `npm test` here. Requires Node with native TypeScript stripping for
source-level tests (tested on Node 26). The suite uses temporary homes,
Pi package discovery, ExtensionRunner, SessionManager, ModelRuntime,
ModelRegistry, a faux provider and Pi editor/overlay components. The terminal,
theme, notifications and main editor are test doubles. No real API key required.

Test key: C = both compatibility workloads; H = Pi package loader; Q =
manager/queue; I = manual import; S = settings; L = shutdown; B = branch;
G = geometry; E = fresh routing/errors; P = selection and paste tests.
To compare **C** separately against a trusted installed upstream package:

```sh
BTW_COMPARISON_PACKAGE=/absolute/path/to/upstream node --test --test-name-pattern=compatibility test/host.test.mjs
```

The two shared workloads cover non-TUI/no model and a floating question,
provider request and parent preservation. Other automated checks exercise
only the owned implementation. Before replacement, compare manual rows in
separate homes with identical histories, including active main submissions,
focus under other overlays, narrow terminals, real clipboard, custom bindings,
provider authentication and reload. No claim of physical terminal parity.

MIT. See [LICENSE](LICENSE).

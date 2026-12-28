# Plan in @tahabakhit/pi-flow

Interactive read-only planning is part of [Flow](../README.md). Disable
any other Plan extension. No build, service or companion extension is required.

## Use

- `/plan` opens a menu. `/plan start` enters without a model call.
  `/plan tools` selects a narrower workflow policy before starting.
  `/plan <request>` starts or continues planning. Other than export,
  subcommands match exact words: `/plan start a migration` sends a request.
- Have Pi inspect the project, ask questions, then submit Markdown. Use
  Ctrl+Shift+S or the menu to switch between native questionnaires and plain
  discussion. `/plan finalize` explicitly requests a final plan.
- **Submission is not approval.** Stay is the first review option. Escape
  keeps the proposal read-only. `/plan show` displays it. Follow-up input
  invalidates the previous approval candidate. Discussion skips automatic
  review; open `/plan` manually. Use that command for a fresh-session handoff.
- `/plan edit` or **Edit proposal…** opens Pi's editor for a ready or saved
  proposal. Submit to replace the branch snapshot, **not** to approve it.
  Esc leaves it unchanged. This makes no model request and writes no draft file.
  A ready plan stays read-only; a saved one stays outside planning. Asking for
  revisions to a ready plan sends the edited text as an unapproved draft.
  Use `/plan show` to review the result before approving.
- Use `/plan save` then `/goal --from-plan` to start a bounded
  objective instead. Saving alone never starts work. Review the full plan and
  confirm automatic turns separately. This leaves the saved proposal intact.
- `/plan implement` or **Implement here** explicitly approves the exact
  ready or saved plan and starts work. No need to exit first.
  `/plan save` leaves planning and keeps one proposal on the current branch.
  `/plan export [path]` creates a new file exclusively (default `PLAN.md`);
  it exits a ready workflow but leaves a saved or retained plan alone.
  Export is an explicit user write, not a model tool.
- `/plan exit` or `/plan off` discards or clears the current slot without
  starting implementation. **Save, ready export and exit restore ordinary
  tool permissions.** They don't authorize work or block later normal turns.
- `/plan settings` selects implementation retention for this session. Optional
  `pi-plan-mode.json` in Pi's agent directory is read, never written, at
  session start. Supported keys are inventoried below. Missing is normal.

Use TUI or RPC for dialogs and approval. Print/JSON clients should not load
this interactive extension by default. If loaded, use explicit routes;
questions fail without waiting and menu, settings, show and implementation
require UI. State transitions require idle Pi and an empty queue.

## Boundary and migration

Pi's native `tool_call` gate checks each call, including each nested
Codemode invocation. Plan never widens Pi's active set. It admits only the
two registered helpers and the frozen subset of native `read`, `grep`,
`find`, `ls` and `codemode`. Enable desired inspectors in Pi first. SDK
hosts should register Codemode as `builtin:codemode`, not an anonymous
inline factory. Shell, PowerShell, edits, writes, custom overrides, arbitrary
MCP/deferred tools and delegation are denied regardless of configuration.
Ready locks all tool calls. The gate applies to model tools, not to other
trusted extensions' own code, other processes or arbitrary user commands.
It does not sandbox Pi, restrict readable secrets, disable Codemode's model
APIs or prevent session/cache/temp writes. Use OS isolation for those needs.

Complete, export or clear upstream plans before switching packages. Do not
resume an upstream planning branch assuming protection: this implementation
uses its own branch-local `tahabakhit:plan:v1` entries. No upstream state
import or cross-process locking. Session history, summaries and user prompts
can contain sensitive plans even after exit. To recover after a failed
kickoff, inspect history or return to the source branch before approval.
Pi sends same-session prompts asynchronously; preflight is not delivery proof.

## Settings

The optional `pi-plan-mode.json` accepts `defaultPlanTools` (a subset of the
inspectors above), `thinkingLevel`, `defaultPlanExportPath` (default `PLAN.md`)
and `implementationPlanRetention` (`clear-on-start`, `clear-after-first-run` or
`keep`). Set `lastInteractionMode` to `discussion` to start in discussion mode
unless `rememberInteractionMode` is false.

# @tahabakhit/pi-plan

Interactive read-only planning for Pi 1.10.0. MIT, independent version 0.1.0.
Load the package directory with `pi -e ./packages/pi-plan` from the checkout,
**without** any other Plan extension. Pi loads the default factory in
`index.ts`; no build, service or companion extension is required.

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
- With Goal 0.3+, use `/plan save` then `/goal --from-plan` to start a bounded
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

## Feature decisions

Source for **every row**: installed `@narumitw/pi-plan-mode` **0.66.1**
(roadmap baseline 0.66.0), README, command-workflows and settings docs,
manifest and source inspection. Owner for every row: **pi-plan**.
Original implementation, no vendored upstream code, templates or UI assets.
Decisions are proposed migration differences, not clearance to retire upstream.

Evidence: **A/B** = same offline test against each package in separate homes.
Other test names abbreviate owned-only cases in `host.test.mjs`; **manual**
is an outstanding comparison, not a passing result.

| Upstream feature / default | Decision and reason | Comparison or check |
| --- | --- | --- |
| State-aware /plan, start, prompt, no startup flag | Preserve user entry points; Stay first to prevent accidental approval | A/B start; interactive prompt |
| tools, selectable policy before start | Preserve cancellable workflow selection; restrict to native inspectors | frozen inspector; workflow mutex |
| defaultPlanTools, automatic safe built-ins | Replace with native source checks at start and call time; include active Codemode automatically, never grant inactive direct tools | frozen inspector; A/B nested |
| Direct, nested, deferred, hidden, late or replaced tools | Preserve per-call enforcement without changing active schemas; reject unknown origins and exposure | A/B nested; frozen inspector; mixed script |
| Limited Bash and PowerShell, safeSubcommands, tests/builds | Remove rather than run possibly mutating project code; also intercept user_bash | direct and nested gates; manual PowerShell |
| Custom MCP, orchestration and tool_search opt-ins | Remove trust overrides for a fixed read-only policy | deferred calls; manual native MCP |
| Managed editable draft and snapshot | Native human editing of ready and saved snapshots; no draft files or special model write bypass | human edit; stale edits; edited draft |
| Prompt template, before_agent_start | Preserve goal/change/verification guidance via native sections, no mandatory headings | strict prompt |
| plan_mode_question: 1–3 questions, 2–4 options, Other, notes, review | Preserve through sequential native dialogs, 4,000-character inputs; replace custom editor, tabs and keyboard navigation for RPC compatibility | questionnaire |
| Free discussion, remembered interaction mode | Preserve toggle and restored state; read lastInteractionMode and rememberInteractionMode, remember changes in memory only | questionnaire; manual reload |
| Ctrl+Shift+S interactionShortcut; optional toggleShortcut | Preserve fixed interaction shortcut, no configurable bindings or optional global toggle to avoid extra collisions | manual TUI |
| plan_mode_complete: nonblank ≤50,000 characters, stop | Preserve immutable submission and native terminate hint; batches and nested outer scripts can continue, but the gate stays locked | invalid completion; mixed script |
| finalize, one structured retry | Preserve one retry on explicit command and normal prose settlement only, no phrase detection | interactive prompt |
| Ready review, stay, revise, discussion | Preserve idle review at agent_settled, never approve from a tool or assistant text | automatic menu; cancelled approval |
| show, status, widget, pane, F4, pane settings | Preserve notifications, status and native TUI widget; omit floating/fullscreen previews, custom renderers and mouse controls to avoid layout ownership | branch-local resume; manual TUI |
| implement here, model/auth failure | Preserve preflight; default sends exact plan even here so compacted history suffices | automatic menu; failed auth |
| Fresh linked implementation | Preserve via command-only newSession and withSession, keep source; reopen /plan for this action | fresh handoff (replacement stub); manual live replacement |
| defaultImplementationModel, defaultImplementationThinkingLevel, one-shot settings | Replace with destination Pi defaults; no destination model overrides or durable intent queue | manual model switch |
| save: one session-local slot outside planning | Preserve overwrite prevention and exit from restricted mode | A/B save; branch-local resume |
| export, defaultPlanExportPath, no overwrite | Preserve exclusive file creation, missing parents, relative/absolute, @ and ~/; retry via explicit command | A/B export; export conflict |
| exit/off, suppress completion in later context | Preserve context filtering for paired direct and nested results without rewriting history | save and exit suppress |
| implementationPlanRetention | Preserve clear-on-start (default), clear-after-first-run and keep via prompt section and settlement cleanup | retained implementation; first-run retention |
| thinkingLevel: inherit or explicit | Preserve fixed Pi levels and restore prior level on leaving planning | manual reasoning-capable model |
| Settings UI, persistence, hot reload | Replace with session retention selector and read-only settings subset to avoid global writes; invalid JSON warns, unrecognized options ignored | retained implementation; manual invalid file |
| Resume, compaction, fork, tree, shutdown | Preserve branch snapshots via appendEntry, session_start/tree/shutdown; no unchanged shutdown writes | branch-local resume; manual live fork and reload |
| Busy runs, cancelled dialogs, unavailable tools | Preserve idle guards and cancellation; refuse start with missing helpers, restore stays restricted | busy guard; cancelled approval; manual missing helpers |
| Anonymous workflow:mutex:v1 agent-workflow | Preserve cooperative ownership for active, ready and retained implementation; conflict on restore locks tools pending exit/reload | workflow mutex; installed Goal coexistence |
| TUI/RPC and print/JSON restrictions | Preserve no unattended approval or dialogs | print; offline RPC UI callbacks; manual terminal and wire RPC |

## Verification

With Pi peers and development dependencies installed, run `npm test` here.
The suite loads the manifest through the real Pi SDK, uses disposable homes,
a scripted offline model stream, simulated UI responses and the native
Codemode runtime. For a trusted local upstream installation, run
`PLAN_REFERENCE=/absolute/path/to/package npm test` separately; this runs
only the two shared workloads. No provider, credentials, remote mutations,
live hooks, real terminal, CI or release tests are required or implied.

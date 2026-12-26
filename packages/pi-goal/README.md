# @tahabakhit/pi-goal 0.3.0

Track a checklist with [`/progress`](PROGRESS.md) without starting an objective.
Remove standalone Progress before loading this version. Existing progress
and Goal 0.2 checkpoints keep their formats. Updating the checklist does not
start a goal, count as verification or reset the no-progress limit.
For just the checklist, load `progress/index.ts` instead of the whole package.

## Objectives

One branch-local objective for Pi 1.10.0. MIT. Independent extension; no
profile, service, other workflow extension or non-peer dependency required.
From the checkout, use `pi -ne -e ./packages/pi-goal`. Never load another
Goal implementation in the same process. Paid turns and workspace changes
are possible, including on wake. Pi's permissions still apply.

```text
/goal --tokens 100k Fix the parser and run npm test
/goal status
/goal pause
/goal edit --tokens 150k Fix the parser and run npm test and npm run lint
/goal resume
/goal clear
```

- With Plan, use `/plan save` followed by `/goal --from-plan`. Inspect
  the full objective and confirm in TUI or RPC to start automatic turns.
  Only the latest saved plan on this branch qualifies. A new proposal,
  a changed branch during confirmation, or a combined objective over
  4000 characters prevents launch. Use `/plan edit` to shorten a plan.
  The saved plan remains available and is not marked complete by Goal.
- In the TUI, `/goal` opens a native menu with status, limits and applicable
  actions. Esc cancels. Clearing requires confirmation. If the branch or
  objective changes during a dialog, reopen the menu. Starting or editing
  a running goal can trigger a model request. Outside the TUI, bare
  `/goal` shows status; `/goal status` works everywhere. Supply 1–4000 characters to start; decimal k/m budgets
  are cumulative. Clear an unfinished goal before starting another. Start,
  edit and resume require idle Pi. An edit keeps prior usage and, unless
  replaced, the budget. Editing a stopped goal does not start it.
- Pause cancels running work or a wait. Clear (alias `stop`) forgets the
  current branch's goal, not historical entries. Only paused, waiting or
  blocked goals resume. Resume rotates the ID and requires fresh checks.
  Completed goals cannot be resumed, paused or edited.
- `goal_complete(goal_id, summary)` must stand alone, cite outcomes and
  verification, and follow a successful observation (read, grep, find, ls,
  bash, remote_bash or powershell). Known file mutations and tool failures
  invalidate earlier observations. Checks started before an edit cannot
  verify it. The state records a tool call ID, not its potentially sensitive
  output. Inspect the actual result in Pi. Neither a successful command nor
  a text filter proves relevance, detects every mutation (especially shell
  edits), or proves that every requirement passed.
- `goal_blocked(goal_id, reason, evidence, repeated_turns)` requires at least
  three responses and three reported consecutive attempts on the same
  external blocker. The model attests to their cause and consecutiveness.
- `goal_wait(goal_id, reason, resume_after_ms?)` yields until a message,
  explicit resume, or a single safety deadline (10 seconds minimum). Arrange
  a wake before waiting. A message does not prove the job succeeded. Pi must
  remain running for timers; they do not keep a print process alive. Reload
  re-arms a live wait, but startup, fork, session resume and tree navigation
  disarm historical work. Use `/goal resume` explicitly.
- Goal tools are model-only, even with Codemode only. Registration does not
  authorize use. Inactive, mismatched and mixed control calls are rejected.
  All three must be enabled. Terminal tool results include `details.goal`;
  JSON clients can consume those and branch checkpoints without parsing TUI
  output. A tool result, not another model request, is the final report.

## Limits and ownership

Optional `pi-goal.json` in Pi's agent directory, read on session start/reload:

```json
{
  "continuationLimits": { "automaticTurns": 25, "noProgressTurns": 3 },
  "defaultWaitDelayMs": 300000
}
```

Use nonnegative integer automatic turns and positive no-progress turns.
Null limits fall back to finite defaults. Wait accepts 10000–2147483647 ms
or null (off). Invalid limits fall back to defaults. No settings are written.
Only the direct response to start, edit or resume is free of the response
counter. Resume from waiting keeps the count. Tool loops and external wakes
count. Consecutive turns without successful work pause the run. Budgets use
reported assistant total tokens or input + output + cache reads and writes,
not price, standalone compaction or other extensions' usage. Accounting is
post-response: a final request can overshoot. Missing usage with a budget
pauses work. A provider must honor cancellation. This is not a billing cap.

The active contract is added to each request, not the persisted prompt.
The latest `pi-goal:v1` custom entry on the branch is a detached snapshot or
null tombstone. It includes status, objective, counters and any reason,
deadline, observation or evidence. Avoid secrets in objectives and reports.
Goal uses Pi's `agent_before_settle`, yields to existing continuation proposals,
and observes `agent_settled` for cancellation. To keep another extension from starting a competing loop, query synchronously using the
same Pi event bus and session manager:

```ts
let owned = false;
pi.events.emit('pi-goal:query', {
  session: ctx.sessionManager,
  reply: ({ ownsContinuation }) => { owned = ownsContinuation; },
});
if (owned || event.continue) return;
```

The reply also includes a detached `goal`. Do not start another workflow on
a Goal's terminal result. Goal answers and checks `workflow:mutex:v1` with
`{ session: ctx.sessionManager, group: "agent-workflow", busy: false }`.
A cooperating owner sets busy to true synchronously. This is not a lock
against other processes or uncooperative extensions.

## Migration and feature decisions

The objective controller is an original implementation. For the progress module see [provenance](PROGRESS.md#license-and-provenance). Compared against the installed MIT
`@narumitw/pi-goal` **0.57.0** by narumiruna (roadmap inventory: 0.56.0),
its source, README, settings and continuation notes. No upstream code,
templates, UI assets or dependencies bundled. The owner of all rows is
pi-packages / pi-goal. Tests named below are package tests unless marked review.

| Source feature and observed behavior | Decision and reason | Check |
| --- | --- | --- |
| 0.57 commands, stop alias, edit, completion suggestions, no dedicated shortcut | Preserve text interface; refuse implicit replacement to prevent lost work | strict budgets; blocker; limits |
| 0.57 TUI menu, settings editor, wait rendering, status, elapsed time | Native TUI actions, read-only limits, text status and footer. No settings writes or cost/time estimate | native Goal menu; mixed wait; TUI visual review pending |
| 0.57 persisted active/inactive prompt, stale-ID checks | Improve with request-only context, fresh ID and legacy contract filtering to prevent accidental reactivation | real Pi loads; stale ID |
| 0.57 three model-only tools; wait alone | Preserve schemas, require all controls alone to avoid racing mutations; require all enabled | mixed wait; Codemode only |
| 0.57 summary and contradiction checks | Strengthen with observation gate; do not infer success from prose | verification rejects; shared workload |
| 0.57 external blocker, repeated turns and evidence | Preserve plus plausibility check on reported count | blocker |
| 0.57 external wake and optional five-minute deadline | Preserve, clamp short deadlines, cancel on transitions, defer while busy | deadline; wait without deadline; shared workload |
| 0.57 settled dispatcher, queued work, retries and compaction | Replace with Pi 1.10 in-run continuation boundary and idle timer; avoid duplicate follow-ups | real Pi loads; native abort; provider failure |
| 0.57 25 automatic responses, optional unlimited, user-input resets | Retain finite defaults; only explicit commands refresh allowance so messages cannot silently buy more work | automatic response; mixed wait |
| 0.57 three repeated tool-free outputs | Replace fingerprint with consecutive lack of successful work, including failed tools and varying prose | automatic response |
| 0.57 cumulative --tokens, budget wrap-up | Preserve accounting, stop without an extra paid wrap-up; raise exhausted allowance explicitly | limits |
| 0.57 completion summary enabled by default, custom Markdown template | Remove extra out-of-budget run and template loading; use evidence result | shared workload (upstream summary disabled) |
| 0.57 usage retry opt-in, reset hints, provider error waits | Remove custom recovery; defer native retries to Pi, pause residual failures instead of indefinite paid wakeups | provider failure; live quota untested |
| 0.57 goal-state, objectiveEntryId and compaction | Import full and same-branch reference checkpoints stopped, write independent snapshots. No retired global file or cross-branch lookup | same-branch; real reload |
| 0.57 mutex and optional managed-run RPC (off) | Preserve cooperative mutex; replace unauthenticated start RPC with read-only ownership query | real reload; integration pending |
| Personal Goal 0.1.1, goal_update, 20 continuations | Import pi-self-setup-goal stopped, replace update tool, never reactivate complete through pause/resume | same-branch; real Pi loads |
| Personal Finish 0.1.1, one extra turn and shell heuristic | Adopt revision ordering concept, not promise detection or a second loop | verification rejects; Codemode only |
| Personal Delivery 0.2.0, global contract and review command | Scope verification to active requests; review/delegation is separate | real Pi loads |

The older personal checkout already declares **the same scoped name at
0.1.1**. Version 0.2.0 introduced incompatible checkpoint and tool changes.
Check registry history again before any release. Remove the previous
registration and load this local directory explicitly in a fresh session.
Copy needed objectives first. Old readers do not understand new checkpoints;
do not alternate implementations in one history.

## Verification

Use Node 24+ and installed peers/dev dependencies. `npm test` runs isolated
offline tests with real Pi sessions, a scripted stream, temporary homes and
a local fixture. Repeat the two shared workloads in a separate process
against an already installed upstream directory:

```text
GOAL_COMPARE_PATH=/absolute/path/to/upstream node --test --test-name-pattern='shared workload' test/host.test.mjs
```

No live model, provider retry/quota, end-to-end compaction, multi-process,
visual terminal, macOS or full bundle coexistence claims. Remaining
comparisons are source review and candidate tests, not paired production
measurements. The differences above require review before replacement.

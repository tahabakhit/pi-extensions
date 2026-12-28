# Goal in @tahabakhit/pi-flow

Track a checklist with [`/progress`](PROGRESS.md) without starting an objective.
Remove standalone Progress before loading this version. Existing progress
and Goal 0.3.0 checkpoints keep their formats. Updating the checklist does not
start a goal, count as verification or reset the no-progress limit.
For just the checklist, load `progress/index.ts` instead of the whole package.

## Objectives

One objective per branch. No other package is required.
Goal is part of [Flow](../README.md). Never load another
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
  three consecutive tool-backed turns. Checklist updates, prose and Goal
  calls do not count. The recorded count cannot exceed the observed streak. The model must still assess relevance, the common cause
  and whether independent work remains.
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
  "profile": "standard",
  "continuationLimits": { "automaticTurns": 25, "noProgressTurns": 3 },
  "defaultWaitDelayMs": 300000
}
```

The standard profile defaults to 25 automatic responses and 3 idle turns.
For longer runs, use `{"profile":"autonomous"}` (100 and 5). Explicit limits
override the profile. After three or more consecutive tool-backed attempts
at the idle limit, one additional response can report a blocker. The automatic
response and token caps still apply. Checklist updates do not qualify.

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

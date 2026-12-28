# Interactive workers and native workspaces

For command syntax and operational limits, see the [user guide](../README.md).
For reproducible checks and the difference between a trial, a merge and a
deployment, see [validation](validation.md).

## Runtime boundaries

| Owner | Responsibility |
| --- | --- |
| [Pi extension](../src/index.js) | Register `/rex`, cache the current location, check trust and obtain consent. No background worker discovery. |
| [Rex CLI](../src/cli.js) and [workspace](../src/workspace.js) | Resolve the pane, open native blocks and keep terminal input and focus under user control. |
| [Shell tasks](../src/tasks.js) | Run confirmed shell code and track process exits. A shell exit is not an agent answer. |
| [Review routing](../src/review.js) | Choose a local prompt, a managed review, an explicitly unmanaged request or a refusal. |
| [Worker manager](../src/workers.js) | Serialize launch/interrupt dialogs, enforce capacity, verify identity and record delivery. |
| [Harness adapters](../src/review-files.js) | Select exact CLI versions, prepare evidence and verify native transcripts or exports. |
| [Codemode](../src/tools.js) | Expose three script-only calls to the same manager, never a separate authority to close panes. |
| [Proposal validator](../src/proposal.js) | Build a human-reviewable diff in a private Git repository, not a checkout mutation. |

An interactive worker is a native TUI in a visible Rex terminal. The extension
does not install a plugin into it. The manager subscribes to the selected
server and session [before allocating the pane](../src/events.js). Each
monitor has a three-second subscription deadline, a bounded stream buffer
and a 30-minute lifetime. It buffers at most 256 early events until the
split returns a full block ID. Corrupt or lost observation ends control.

### What counts as delivery

1. **Approve.** Resolve the harness, revision, model, input scope and local
   Rex location. Confirm once per launch. Subscribe, prepare evidence and
   recheck the revision, parent and location before opening the pane.
2. **Observe.** Match the block, app and root process. Hax and OpenCode
   also require a verified idle state before pasting within 15 seconds.
   Never answer a trust dialog. A process change, takeover or failed
   verification leaves the pane alone.
3. **Verify.** A terminal event only triggers a read. Bind the exact prompt,
   model and turn to a complete response. File-backed transcripts and
   OpenCode exports are bounded at 8 MiB. Do not scrape screen output.
4. **Deliver.** Record `pi-rex:answer:v1` on the parent Pi branch with
   `triggerTurn: false`. Check its content, job, revision, turn and entry
   against the branch. A Codemode preview is not that receipt.
5. **Finish or hand off.** Only a live, owned, delivered job can be
   confirmed for closure. Recheck process, focus, ownership, status,
   revision and answer. Use `block.close` for that exact block, never a
   tab or layer. Handoff ends monitoring without sending input.

`pi-rex:review:v1` checkpoints retain identities, state and revision, not
authority. After reload, an explicit recovery on the original branch can
record an eligible completed review once. It cannot resume monitoring or
close the pane. Proposals deliberately cannot recover from a checkpoint.
A reset cancels pending approvals and waits. It does not terminate the
worker. The final ownership check and the Rex operation are separate;
there is no atomic compare-and-close or compare-and-send.

## Design constraints

`/rex review` reviews in the current Pi session. `/rex review adversarial --staged`
asks Claude Code on Opus for an independent review of the index. Pi resolves the
scope, shows what will be shared, then opens a fresh interactive reviewer in Rex.
The user can inspect or take over at any time. Pi verifies the answer against the
same revision, keeps the result and closes the worker only when no follow-up is
needed. A viewer displaying the reviewed files belongs to the user and stays open.

Keep normal Pi sessions small. Use Rex's CLI and server API, not a new daemon,
agent runtime or mandatory Rex plugin. Keep headless Roam delegation separate.
No new worker skills, personal plugins, hooks, MCP servers or inherited chat history.
Preserve native authentication, built-in tools and managed policies. Never change a
user profile or copy credentials to obtain a clean launch.

## Compatibility evidence and decisions

### Rex discovery

- [x] Compare the web and MCP indexes and inspect the connected server's block and
  method schemas. On Rex 1.1.0-snapshot.3930 (API 75), nine flavors include
  `com.superlogical.fs.browser` (`working_dir`) and `com.superlogical.viewer.file`
  (`path`). The browser's `selected` returns `items`; the viewer has `open` and
  `reload`. Neither is a web browser or a semantic Git diff viewer.
- [x] Reproduce capability discovery against Pi 1.12.0. `rex block types --json`
  returned 246,741 bytes. The original 65,536-byte limit in
  [cli.js](../src/cli.js) produced `killed: true, truncated: true`.
  A 1 MiB limit returned all nine flavors. Discovery is on demand; startup
  still uses the normal buffer.

### Native blocks and layout reliability

- [x] Add bounded, on-demand capability discovery to `/rex doctor` and the new
  block commands. Use a separate limit for discovery, keep the normal limit,
  and distinguish unavailable, malformed or truncated results from an absent
  flavor. Do not put raw schemas into Pi's prompt or query them at every startup.
- [x] Add `/rex files [directory]` and `/rex view <path>`. Use explicit server,
  session and pane identity, pass paths as JSON data, preserve focus and reject
  ambiguous targets. Extend `/rex panes` to include visible non-shell blocks;
  keep `/rex ports pick` terminal-only. Read a browser selection only on request.
  Resolve symlinks and ask before using anything outside the trusted project.
- [x] Add `/rex workspace explore` with browser and viewer in one nested
  `session.new_split`. Use a full anchor ID, not a simultaneous window ID.
  Recheck location after confirmation. Use one idempotency key per operation;
  never fall back to a second creation after an ambiguous reply. Keep older
  shell-only layouts available when the new methods are absent.

**Live check (API 75):** invoked the command handlers with Pi 1.12's executor
and a test UI. Rex opened the nested layout without moving focus. Both direct
and selected paths rendered the same synthetic file, including a space in its
name. Cancelling an outside path opened nothing. In a session with no app
attached, the first terminal `resize` started the browser UI. The full
`session.describe_block` response was 66,050 bytes; method schemas now use
the same 1 MiB discovery limit as block types. Normal calls retain 64 KiB.

**Checks:** large, missing and truncated schemas; paths containing spaces and shell
characters; moved pane; cancelled confirmation; absent selection; duplicate reply;
failed nested layout without a second split. Existing shell tasks still work.

### Interactive Pi and Claude reviews

**Offline checkpoint:** [the PTY test](../../../tests/rex-pty.py) ran separately with
Pi 1.11.0 and 1.12.0 against a loopback fixture in a temporary home. Both performed a real
`read` call and returned the complete 75,021-byte answer while the TUI stayed
open. [The collector](../src/pi-turn.js) checks the fresh v3
session, directory, provider, model, exact prompt, parent chain, tool results
and final stop reason. A subsequent user turn disqualifies the old answer.
This is a candidate result, not acknowledgement or permission to close a pane.

**Live fixture (Pi 1.12.0, Rex API 75):** subscribed with `rex events -s`
before launching an unfocused interactive Pi split. Polling saw only `idle`
and `done`; the session stream captured `idle → working → done` in
`block_event` / `program_status_changed`. Match the full block ID and root
record's owner PID to the terminal process. The creating CLI released its
block ownership on disconnect, so that event alone does not signal takeover.

The test driver verified all 75,021 bytes against the fixture, rechecked
the process, session, turn, entry and status, then called `block.close` with
the worker ID and `keep_last: true`. The six other blocks and focus were
unchanged. This exercised the successful path only: separate checks and
close are not atomic. The manager therefore requires explicit
confirmation for closure. A recovered result never restores permission to close.

Two launch details matter on these versions:

- Pi can emit `idle` before accepting keyboard input. The test uses the native
  initial message and an `@file` for synthetic evidence instead of injecting
  keystrokes. For a live worker, approve the exact evidence and establish
  observation before launch. Never put patch contents in process arguments.
- `--no-context-files` alone did not exclude global `SYSTEM.md` and
  `APPEND_SYSTEM.md`. Explicit empty `--system-prompt` and
  `--append-system-prompt` arguments excluded both test markers. The fixture
  verifies the declared tools, not filesystem containment, authentication,
  managed policy or provider routing in a real profile.

**Integrated offline:** [workers.js](../src/workers.js) monitors
three workers by default, with one scoped event stream per active review and a
30-minute monitoring limit. It checkpoints IDs and the Git revision on the
parent branch. A confirmed `/rex finish` requires an exact branch receipt and
rechecks the worker. After a disconnect or reload, `/rex collect` can verify
a finished turn without restoring ownership. A handoff ends monitoring.

**Integrated Rex tests:** [rex-live.py](../../../tests/rex-live.py) drives the
actual Pi TUI command and confirmation dialogs on a disposable socket.
[rex-claude.py](../../../tests/rex-claude.py) runs the same path with Claude Code
2.1.355 and 2.1.358 in a loopback-only Linux network namespace. Pi 1.11.0 and
1.12.0 both received the full fixture answer, preserved focus and closed only
the acknowledged worker. Reloading Pi while a staged review was running
allowed a single explicit collection without restoring closure rights.
An untrusted Claude folder produced `blocked` and zero API requests. The
trusted fixture included a thinking block that never reached the parent.
These tests do not exercise real accounts, deployment
policy, attached GUI client ownership or a live provider.

On Claude Code 2.1.355, a synthetic HTTP 400 with `--model opus` caused
retries on older Opus models. With the explicit ID `claude-opus-5-6` the
same experiment stayed on one ID. The [adapter](../src/claude.js)
checks the model, request, exact attachment, ordered content blocks and
terminal turn record. It handles a delayed JSONL flush after `done` with
bounded local reads. Recheck the format and flags before supporting new
versions; do not infer provider availability from the mock.

- [x] Use a fixture TUI first. Record a task ID, parent session and branch, full
  worker block ID, expected harness, review revision and turn boundary. Subscribe
  before submitting input. Show the TUI without stealing focus. Provide an
  explicit handoff to the user; never type into an ambiguous or repurposed pane.
- [x] Separate launch, readiness, running, blocked, answer received, acknowledged
  and closed. A status badge, process exit or stale screen is not a result. Match
  the final answer to the task and turn. Test a long answer beyond one screen.
  If completeness or ownership is uncertain, leave the pane open and tell Pi why.
- [x] Verify clean interactive launch and the declared tool set with synthetic
  inputs. Claude gets a patch-only directory and no model tools. Pi uses
  read tools for working changes and none for staged changes.
- [ ] Before deployment, complete the [attached-client and account checks](validation.md#before-daily-use).
- [x] Only after Pi receives and verifies the full result, close the exact owned
  worker block if no follow-up is needed. Never close a whole layer or tab.
  Failed, blocked, uncertain and user-controlled sessions stay open. Do not
  change the lifetime of `/rex run`, user terminals, servers or viewers.

**Checks:** fast answer, stale `done`, user takeover, denied permission, duplicate
notification, truncated output, lost connection and parent reload. A stale or
missing answer must never be reported as “No findings” or trigger cleanup.

### Other harnesses, orchestration and interruption

**Codex 0.179.0 — blocked.** [The isolation probe](../../../tests/rex-codex.py)
compares fresh and customized synthetic homes. In both, Rex reported
`app=codex` and `done`, but the TUI passed `@patch.txt` literally without
attaching the diff. The customized run included global instructions and
skill metadata and started the marker MCP command. This happened with
`--no-daemon`, read-only sandboxing, disabled shell, hooks, plugins, apps,
memories and subagents, and overrides for project docs and MCP servers.
The interactive CLI rejects `--ignore-user-config`; `codex exec` accepts it
but is not interactive. Do not use a prompt fallback, modify profiles or
copy credentials. Recheck native isolation, evidence input and turn identity
before enabling a future adapter.

**Hax 0.8.0 — managed.** [The integration test](../../../tests/rex-hax.py)
uses the OpenAI-compatible backend. Positional prompts require print mode,
so the [adapter](../src/hax.js) starts an interactive
`--raw` TUI with an explicit provider and model. It verifies root idle
status, executable, PID, focus, ownership and revision before one
`rex send --submit` over stdin. It rejects terminal controls other than LF
and tab. The check and paste are not atomic. A separate per-job state
directory scopes the v1 transcript; native config and auth are not copied.
The fixture saw one user message, no tools or custom instructions, and a
75,021-byte answer without reasoning. A filtered response ended in
`error` with no parent receipt; the worker stayed open.

**FreeHand 0.1.3 — blocked.** [The isolation probe](../../../tests/rex-freehand.py)
compares two untrusted folders with fresh and customized synthetic profiles.
Folder distrust omitted the project instructions, but not personal
instructions, skills or the list of MCP servers. The OpenAI-compatible
request offered Bash in both cases. The fixture executed no model tools.
The TUI did not attach the contents of `@patch.txt` or leave a Rex status
record after replying. Do not substitute a new `FREEHAND_HOME` to bypass
the shared auth and settings directory.

**OpenCode 2.5.1 — managed.** [The adapter](../src/opencode.js)
uses the full `--standalone` TUI. The mini interface did not leave a Rex
status record. A new TUI with a missing configured model silently selected
another model from the same provider. The adapter checks `models`, creates
an empty session with `api session.create` and an explicit provider and
model, then opens that exact session. The prompt and diff never enter
argv. Before pasting, Pi checks the empty export, directory, model, process
and ownership. The worker has private config and UI state, a deny-all
tool policy and no title generation. The native data directory remains
available for authentication and session storage.

Rex reports `working` for both the root and the matching `ses_…` ID, then
root `idle` on success **or failure**. Require the exact session export,
one matching user message, one complete assistant response without tool
calls and a successful terminal record. [The fixture](../../../tests/rex-opencode.py)
tests success with a long reply, reload recovery without ownership,
a missing model with no evidence sent, and a length limit. OpenCode made
two native continuation requests after the limit. Pi rejected the result
and left the pane open. This is not a one-request quota guarantee.

**Codemode — read-only reviews.** [tools.js](../src/tools.js)
registers `rex_spawn`, `rex_status` and `rex_stop` in parent Rex panes. Direct
calls are blocked even if tool search declares the tools. The script can read
a verified answer while Pi is busy. Once idle, Pi checks the exact turn and
content again before recording it. Neither a script result nor a checkpoint
authorizes closure. [rex-codemode.py](../../../tests/rex-codemode.py) verifies two
parallel scopes with distinct long answers, a rejected third launch and a
confirmed Pi interruption.

**Interruption — verified against stalled loopback requests.**
[rex-interrupt.py](../../../tests/rex-interrupt.py) checks cancellation of the
confirmation dialog, then an approved stop. One Escape interrupted Claude
Code and Hax. OpenCode 2.5.1 stayed busy after one Escape; two Escapes in
one `rex send-key` command interrupted it. Require its exact busy export,
root and session status records. For Claude and Hax, require a transcript
matching the pending request. If a partial answer or follow-up makes the
turn ambiguous, send nothing. Never retry a key sequence. In all four
TUIs the HTTP request carrying the diff disconnected and the worker stayed
open without an answer receipt. This does not prove a remote provider
stopped generation or billing.

- [x] Share command and tool state, serialize confirmations and allow
  parallel reads. Limit monitored reviews with `PI_REX_MAX_WORKERS` (1–8,
  default 3). Set `PI_REX_WORKER` on workers to prevent recursive launches.
- [x] Verify interruption separately for each managed adapter.
- [ ] Deferred: add follow-up messages only after reliable turn matching. Never
  relaunch after a lost reply.
- [ ] **Paused, not a merge requirement:** validate DeepSeek Harness (`dsh`) and jcode.
  Revisit Codex and FreeHand when clean interactive startup is possible.
  Record each version's clean start, readiness, answer retrieval, interruption
  and recovery behavior.

### Read-only proposals; checkout writes disabled

Keep `rex_spawn` read-only. A separate Git worktree is not a filesystem
sandbox. In [the throwaway probe](../../../tests/rex-worktrees.py) with Git 2.98.0,
two detached worktrees had distinct indexes but a write through a symlink
in one changed the other. Also, `git apply --check --index` accepted a patch
touching an extra file. Neither the working directory nor patch applicability
enforces the user's path permissions.

[The proposal command](../README.md#read-only-patch-proposals)
is user-initiated and Pi-only. It does not expand the Codemode launch
schema or give a worker write tools.

1. [proposal.js](../src/proposal.js) lists linked worktrees
   and checks the selected registration in both directions. Approval binds
   the Git common directory, worktree admin directory, canonical root, HEAD,
   task, paths, modes, blob IDs and contents. Verify checkout bytes against
   committed blobs even if the index hides changes. Within a parent, reject
   reuse of a monitored target or overlapping paths on the same base.
2. Launch the native TUI in a private directory with no model tools. Only
   the task and approved paths and contents go in the JSON attachment.
   [workers.js](../src/workers.js) reuses the review monitor,
   verifies the exact turn, and rechecks the revision before launch, after
   generating the diff and before closure. Checkpoints do not store the task
   or file contents and cannot restore proposal access.
3. Rather than pass a model-authored patch to Git, require an array of
   unique `[path, replacementText]` pairs. Reconstruct only approved blobs in
   a temporary bare repository with its own index and object database.
   Compare the NUL-delimited raw diff to the exact paths, modes and old and
   new object IDs. Return the locally generated diff, never the raw reply.
   No new paths, renames, deletions, mode changes or binary files.
4. [The TUI fixture](../../../tests/rex-proposal.py) exercises success, an extra
   path, drift before launch, during the turn and at finish, and a reload.
   [Unit tests](../test/proposal.test.mjs) also cover isolated
   concurrent rendering, SHA-1 and SHA-256 repositories, symlinks and swapped
   worktree metadata. These checks do not establish cross-process locking.

**Not implemented:** applying proposals. Leave integration to the user.
Before enabling it, require separate approval for the exact generated diff,
serialize integration, recheck the target and guard against concurrent
edits. Never stage, commit, merge, reset or clean up user work automatically.

**Required before enabling writes:** two simultaneous proposals cannot exchange
targets, change another checkout or overwrite intervening edits. Test
competing parents, path aliases, symlink swaps, malformed patches and
restart during approval. Do not require Hub, Sidecar or RaptorPack.

## Deliberate limits

Keep proposals Pi-only and review tools read-only. Additional harnesses,
multi-turn delegation, write access and automatic cleanup are not required
for this preview. Defer a Lua dashboard until native blocks leave a concrete
gap and a version-matched example exists. Do not require Hub, Sidecar,
RaptorPack, tunnels or remote client control.

## References and checks

- Git [linked worktrees](https://git-scm.com/docs/git-worktree),
  [patch checking and application](https://git-scm.com/docs/git-apply)
  and [index and object directory overrides](https://git-scm.com/docs/git#_environment_variables).

- [Block discovery and creation](https://www.superlogical.com/rex/docs/reference/cli#rex-block-types),
  [nested splits](https://www.superlogical.com/rex/docs/reference/api#sessionnew_split),
  [floating layers](https://www.superlogical.com/rex/docs/reference/api#sessionnew_layer).
- [Program status](https://www.superlogical.com/rex/docs/build/program-status#states)
  and [terminal events](https://www.superlogical.com/rex/docs/reference/events#terminal-events).
- Check the target, not a hard-coded version: `rex --autostart=false block types --json`
  and `rex --autostart=false api describe session.new_split --json`. Inspect the
  actual block's available methods before using optional behavior.

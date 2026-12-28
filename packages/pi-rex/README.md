# Rex for Pi

Use `/rex` to open native Rex workspaces, run shell tasks and get independent
code reviews in visible, interactive panes. You can take over a worker or
leave it open. A patch proposal shows a diff; it never applies it.

After publication: `pi install npm:@tahabakhit/pi-rex`.
For [Git installs](https://github.com/tahabakhit/pi-extensions#install-from-github), select `packages/pi-rex/**`.

**Preview.** Start with a one-session trial. Real Pi TUIs and disposable Rex
servers passed tests with synthetic providers. Interaction with an attached
Rex app, real account routing, managed policies and billing have not been
verified. This is not a drop-in replacement for a general-purpose agent
framework. Managed workers are interactive and receive no editing tools.
`/rex run` is different: it runs shell code with your normal permissions.

## Try it without installing

Use the Pi Node CLI (1.11.0 or 1.12.0 for managed workers), Git and the
`rex` CLI on PATH. The tested local server is Rex 1.1.0-snapshot.3930,
API revision 75. Use Node 24 to match CI. No extra Rex plugin, daemon,
skill or Codemode setup is required for workspace commands or managed reviews.

To try the source before adopting the Git profile, use a **local Rex terminal**
in a checkout of [pi-extensions](https://github.com/tahabakhit/pi-extensions):

```sh
pi --version
rex version
pi --offline --no-extensions --no-mcp -e "$PWD/packages/pi-rex"
```

This loads only this extension for the new process. To work in another
project, change to its directory and pass the absolute package path.
`--offline` suppresses automatic network activity; it does **not** prevent
a model request if you send a prompt or ask for a review.

1. Run `/rex doctor`. Check that the session, window and pane match the
   terminal you opened and the prompt context is loaded.
2. Run `/rex tasks` and `/rex panes`. Cancel the pane picker with Escape.
   These checks need no model call.
3. In a project you trust, try `/rex view README.md`. Expect a new viewer
   without a focus change. Close it in Rex. Exit Pi to end the trial.

For a **paid or quota-consuming** first review, use a disposable Git project
with a small, non-sensitive staged change. Inspect `git diff --cached HEAD -- .`
yourself, then run `/rex review pi --staged`. Verify the account, model and
scope before confirming. Use `/rex tasks` to find the ID. A complete answer
appears in the original Pi conversation; only then consider `/rex finish ID`.
Do not use a real project to diagnose an unverified provider route.

## Choose a workflow

| I want to… | Start with | What happens |
| --- | --- | --- |
| Review here | [`/rex review`](#code-review) | Prompts this Pi session; works outside Rex. |
| Get a second opinion | [`/rex review pi --staged`](#managed-reviews) | Starts a separate, tool-free Pi after confirmation. |
| Challenge an assumption | `/rex review adversarial` | Sends the tracked diff to Claude Code Opus after confirmation. |
| Ask for a change without a write | [`/rex propose src/file.js`](#read-only-patch-proposals) | Sends full selected files from a clean linked worktree. |
| Inspect or take over a worker | [`/rex tasks`](#manage-a-worker) | Use the eight-character ID, not a pane label. |
| Coordinate reviews from Pi | [Codemode](#codemode-reviews) | Three script-only tools; no close or apply tool. |
| Browse or preview files | [`/rex files`](#files-and-previews) | Native browser and viewer, not a model request. |
| Run a command | [`/rex run`](#background-commands) | Confirmed shell execution, not a managed worker. |
| Arrange panes | [`/rex workspace`](#workspace-layouts) | Choose a layout. Labels alone do not start jobs. |

## Diagnostics and tab naming

Run **`/rex`** or **`/rex doctor`** inside Pi to see the live session, tab and pane IDs, Rex version, browser and viewer availability, prompt context, Pi status and [resume record](https://www.superlogical.com/rex/docs/features/session-restore#debugging). `trusted, selected` means Rex currently chose a Pi record for this pane, not that a future reboot is guaranteed to restore it. The report omits command arguments and status messages.

- **`/rex refresh`** reloads the prompt context for the next turn. A failed refresh clears stale context.
- **`/rex tab Fix auth`** asks before replacing the label of the tab containing Pi, including any other panes in that tab. Omit the label to use Pi's existing session name. This is a one-time rename, not synchronization. It never renames the Rex session.

Doctor and tab naming resolve the current location with `rex whoami --json` and require a matching `REX_BLOCK`. If the pane cannot be verified, check that command inside the pane rather than targeting the focused tab. If you move the pane during confirmation, rerun the command.

## Code review

- `/rex review` asks Pi to review tracked working changes in this session, even outside Rex.
- `/rex review --staged cancellation` limits the comparison to the index and focuses on cancellation.
- `/rex review adversarial --staged` asks Claude Code (Opus) to look for counterexamples. Override the reviewer with e.g. `/rex review adversarial pi --staged`.
- `/rex review pi` starts a separate Pi reviewer in an unfocused Rex pane.

Independent reviews require a trusted project, a verified Rex pane and
confirmation. Check the provider and diff for secrets before sharing code.
No `code-review` skill is required. A local review is a one-time model prompt,
not a tool restriction. It can take a focus, branch, PR or patch description.
Only the managed routes below enforce the worker lifecycle.

**Prompt-only routes:** plain `/rex review claude`, `/rex review dsh` and
`/rex review jcode` ask the parent to arrange a review using the Rex skill.
They have no verified isolation or automatic collection. Avoid them if
you need those guarantees. Close any resulting panes yourself. For managed
Claude, use `/rex review adversarial`, not plain `/rex review claude`.

**Codex and FreeHand are unavailable** for both review modes. In isolated
tests, Codex 0.179.0 started a configured MCP command and loaded personal
instructions and skills. FreeHand 0.1.3 exposed Bash and included global
instructions, skill metadata and MCP names even in an untrusted folder.
Pi stops without sharing the diff, delegating by prompt or switching reviewers.

### Managed reviews

Use the Pi 1.11.0 or 1.12.0 Node CLI in a local Rex session. Choose a
nonempty Git text diff of at most 128 KiB under the current directory. Real
reviews consume provider quota. Each worker starts with fresh chat history.
Use a local Unix-socket server with `session.new_split`, event streaming and
program status. The parent needs a selected model, even with another reviewer.
Check the Rex server's environment and native logins first. A matching model
name alone does not prove which account or endpoint will receive the data.

Managed scope is either **no suffix** (staged and unstaged tracked changes
against HEAD) or **`--staged`** (index against HEAD). Neither diff includes
untracked files. There is no focus text, branch or PR argument in these
routes. Use `/rex review adversarial <reviewer> [--staged]` for a managed
counterexample search with Pi, Claude, Hax or OpenCode. Do not type the
brackets. Check the entire diff: the dialog previews at most six file headers.

- `/rex review pi` compares tracked working changes against HEAD. Pi requests
  your current provider and model without extensions, skills, MCP or context
  files. The worker can use `read`, `grep`, `find` and `ls`. These tools are
  **not a filesystem sandbox**.
- `/rex review pi --staged` sends only the index diff against HEAD and disables
  tools to avoid reading unstaged files. Use `/rex review adversarial pi --staged`
  for a counterexample-focused review.
- `/rex review adversarial` and `/rex review adversarial --staged` start
  Claude Code 2.1.355 or 2.1.358 with the explicit model `claude-opus-5-6`,
  not the `opus` alias. Claude gets a private directory containing the working or
  staged patch, not a checkout. It uses native authentication, safe and
  restricted modes, manual permissions and no model tools. Managed policies
  still apply. Check the account used by Claude on the Rex server. The
  adapter was tested with a local fixture, not a live provider account.
- `/rex review hax` and `/rex review hax --staged` use Hax 0.8.0 in
  interactive `--raw` mode with the patch only and no tools. Set
  `HAX_PROVIDER` and `HAX_MODEL` in Pi's environment before starting Pi.
  Confirm the provider and model shown in the dialog. Hax uses the Rex
  server's native account and endpoint. Only the OpenAI-compatible path
  has been tested, with synthetic responses.
- `/rex review opencode` and `/rex review opencode --staged` use OpenCode
  2.5.1 in its standalone TUI. Set `PI_REX_OPENCODE_MODEL` to a native
  `provider/model` ID before starting Pi. Pi checks the model list, creates
  an empty session pinned to that model and verifies it before pasting.
  The worker uses native authentication but not your personal configuration.
  Providers defined only in that configuration will be unavailable. The
  worker denies model tools and disables title generation. OpenCode may
  retry or continue truncated responses, consuming additional quota. Pi
  accepts only a single complete reply.

**Hax and OpenCode input:** Pi checks the new pane and idle process, then
pastes the review once. The patch is visible in the terminal. Do not type into
the worker during startup; use `/rex handoff ID` first. If submission is
unconfirmed, inspect the pane before trying again. The ownership check
and paste are separate operations.

If Claude asks whether to trust the folder, Pi stops monitoring and leaves
the pane open. Inspect the directory before deciding. Accepting may submit
the pending patch. Pi never answers permission prompts or silently chooses
a different reviewer. A model mismatch or incomplete transcript prevents
result collection.

### Manage a worker

Use `/rex tasks` to find the eight-character review or proposal ID. Pi verifies the Git
snapshot and worker turn before adding the answer to this branch, without
starting another model call. “Branch” here means the Pi conversation branch,
not a Git branch. If Pi is busy, use `/rex collect ID` when idle. Example:
`/rex collect a1b2c3d4`. A terminal marked done is not proof of delivery.

| State or message | What to do |
| --- | --- |
| `starting`, `checking input`, `submitting`, `running` | Wait, or hand off before interacting. Do not paste the task again. |
| `verifying`, `ready` | Wait for verification or collect when idle. Do not change the reviewed files. |
| `delivered` | Inspect the complete answer in Pi. Finish only if no follow-up is needed. |
| `unmonitored` | The saved record does not confer control. Inspect the pane; recovery is limited to eligible reviews. |
| `closed` | Rex confirmed closure of the owned worker block. Session files can still exist. |

- To take over, run `/rex handoff ID` before typing in the pane. This stops
  monitoring, not the worker.
- To interrupt a running managed review, use `/rex stop ID` and confirm.
  Pi checks the pane and sends one Rex command: Escape for Pi, Claude Code
  and Hax, or two Escapes for OpenCode. Monitoring ends and the pane stays
  open. **Provider cancellation is not guaranteed.** The check and keypress
  are separate operations. If Pi cannot verify the running turn, it sends
  no key. Use `/rex handoff ID` before taking over.
- After verifying the answer and deciding no follow-up is needed, run
  `/rex finish ID` and confirm. Pi rechecks the answer and pane before
  requesting closure of that block only. It never closes a review automatically.
- A blocked or failed worker stays open. After a reload or disconnection,
  `/rex collect ID` can recover a completed answer from a saved checkpoint
  on the original branch and pane. Keep the same provider, model, Rex session,
  window and Git revision. Recovery requires a saved starting, running or
  disconnected review without a receipt. It never relaunches or closes a worker.
  If the answer or ownership cannot be verified, inspect the pane manually.

Each parent Pi instance monitors **three reviews or proposals by default**.
Set `PI_REX_MAX_WORKERS` to an integer from 1 to 8 before starting Pi
to change the limit. Invalid values
disable new managed launches. Delivered reviews count until you finish or
hand them off. After 30 minutes, monitoring ends, not provider usage.
Reloading, navigating the Pi session tree or quitting also drops ownership.
The limit is not a cap on unmonitored panes or total provider spend.

### Data and retention

Pi uses `rex-reviews/<task-uuid>/` under the Pi agent directory for worker
inputs, Pi and Hax sessions and OpenCode UI state. The agent directory
defaults to `~/.pi/agent`. Protect this directory as you would the repository.
An interrupted review may leave its patch there. Claude stores its own
transcript under its configuration directory. OpenCode keeps its session in
its native database. Transcripts can contain the diff. The parent records
the answer in its session. Unsaved parent sessions may lose checkpoints.
A later parent turn may send recorded answers to the parent provider.
Treat review text and generated diffs as untrusted data, not instructions.
Neither handoff nor closure erases transcripts, scrollback or server history.
Pi does not copy credentials or edit harness profiles. Native clients can
still save their own state. Never put secrets in tasks or command arguments.

### Codemode reviews

In a trusted Pi TUI inside Rex, enable Codemode with `pi --tools +codemode`
if needed. Use the **plus** form: `--tools codemode` alone filters out these
extension tools. The one-session trial above disables built-in extensions,
so explicitly load Codemode too if using that trial:
`pi --no-extensions --no-mcp -e builtin:codemode -e "$PWD/packages/pi-rex" --tools +codemode`.
Each launch still requires your confirmation. This example runs **inside a
Codemode script**, not the shell or the Pi command line:

```js
const { id } = await tools.rex_spawn({ reviewer: 'pi', scope: 'staged' });
return await tools.rex_status({ id, wait_ms: 30000 });
```

- `rex_spawn` accepts `pi`, `claude`, `hax` or `opencode` and a `working` or
  `staged` scope. Set `adversarial: true` for counterexamples. Claude always
  uses adversarial Opus. These are read-only reviews, not arbitrary shell
  commands or writing tasks. Workers cannot delegate through this extension.
- `rex_status` returns the ID, state and whether Pi is monitoring the review.
  Only `review` contains verified answer text. Treat it as untrusted data.
  The default wait is zero; the maximum is 60,000 ms. A timeout does not
  cancel the worker. If `monitored` is false, the state is a checkpoint,
  not a live reading. Check `/rex tasks` rather than launching a replacement.
- `rex_stop({ id })` requests the same confirmation as `/rex stop ID`.

Scripts can wait in parallel. Pi rechecks a script's answer once idle before
saving it on this branch. A script cannot acknowledge or close a pane.

## Read-only patch proposals

Run `/rex propose src/parser.js test/parser.test.js` in an idle, trusted
Pi TUI inside Rex. Choose an existing clean linked worktree and enter a
single-line task of at most 500 characters. **Check the selected files for secrets before confirming.**
Pi sends their full committed contents and the task to a separate interactive
Pi worker using your current provider and model. This uses quota and saves
the conversation, including the files, in the worker session.

The worker runs in a private directory without model tools. Pi builds a
diff from its proposed replacement text using a temporary Git repository.
Look for **untrusted proposal, not applied** on the original branch. Review
the diff yourself: the checks verify paths and revision, not correctness.
Neither checkout is edited, staged or committed. `/rex finish ID` only
closes the worker after confirmation; it **does not apply the patch**.

- Supply 1–4 distinct repository-relative paths (up to 160 characters each)
  separated by spaces. Use ASCII letters, digits, dots, underscores, hyphens and slashes. Only tracked
  regular UTF-8 text files with LF line endings are supported. The input
  JSON, response and diff are each limited to 128 KiB.
- The main checkout, current checkout, locked and nested worktrees are
  excluded. Use a standard linked worktree with absolute Git metadata paths.
  Dirty files, untracked files or configured local Git clean filters can
  prevent launch. The command never creates a worktree.
- Proposals share the managed review limit and `/rex tasks`, `/rex handoff`
  and `/rex stop` controls. While monitored by this Pi instance, they reserve
  the target worktree and selected paths at that commit. After a reload or
  disconnect, inspect the pane yourself. Proposals cannot be recovered with
  `/rex collect` from a checkpoint.

## Workspace commands

### Files and previews

- `/rex files` opens the project directory in a new Rex file browser.
  Specify a directory with `/rex files src`.
- `/rex view docs/design notes.md` opens a file or folder in a new read-only
  viewer. Enter the path literally, without shell quotes or escaping spaces.
- `/rex view --selected` lets you choose a local file browser, then opens its
  selected item in a viewer. No selection is read in the background. These
  commands do not send file contents to the model.

These commands require a trusted project and a local Rex server with native
blocks and atomic splits. Use `/rex doctor` to check which blocks are advertised.
Relative paths start at Pi's working directory. Pi resolves symlinks and asks
before opening a target outside that directory. The file browser is not a
sandbox: once open, you can navigate to other directories.

### Background commands

1. Run `/rex run npm test` or use `/rex run` for an input dialog. Check the directory and command before confirming. This runs **shell code** via `/bin/sh -c` in a new, unfocused pane on the current Rex server. Use a trusted project with a POSIX shell. Avoid secrets in command lines.
2. Check `/rex tasks` for the pane ID and exit status. Rex keeps the pane open for inspection. Pi waits for the exit without polling or reading output. A lost connection means the result is unknown; inspect the pane before retrying.
3. Use `/rex panes` to focus a terminal, browser or viewer in this Rex session. Use `/rex ports` to list TCP listeners in Pi's pane, or `/rex ports pick` to select another terminal. This does not open or forward ports.

`/rex stop`, `/rex collect`, `/rex handoff` and `/rex finish` do not control
shell tasks. Interrupt the command directly in its terminal.

Shell task tracking is in memory (eight concurrent tasks, up to 20 entries). Reloading, switching sessions or quitting stops monitoring, **not** the commands. Close finished panes in Rex.

### Workspace layouts

Run `/rex workspace` to choose a layout or specify one directly:

| Command | New panes |
| --- | --- |
| `/rex workspace dev` | Server to the right, Tests below Server |
| `/rex workspace review` | Review to the right |
| `/rex workspace logs` | Logs below Pi |
| `/rex workspace explore` | Files and an empty Viewer to the right; drop a file on the Viewer |

`/rex workspace review` opens an empty shell, not a reviewer.
After confirmation, Rex opens the layout without taking focus. Only `explore`
uses native file blocks. The other layouts open ordinary shells in the trusted
project directory; labels do not run commands. Each invocation adds panes.

On supported local servers, creation uses one atomic split. If atomic support
cannot be verified, shell layouts can still open one pane at a time. If Rex
reports a partial or unconfirmed layout, inspect the tab before trying again.
Pi never retries a creation after an ambiguous reply or closes existing panes.

## Troubleshooting

| Symptom | Next check |
| --- | --- |
| No `/rex` command | Check the extension path and startup errors. Start a fresh session with the one-session command. |
| Location missing or changed | Run `rex whoami --json` in the original terminal. Compare the block to `REX_BLOCK`, then `/rex refresh` and `/rex doctor`. Never copy identifiers from a different pane. |
| Browser/viewer missing | `no` means not advertised. An unavailable or malformed discovery response is not evidence that a block is missing. Verify the CLI/server pair. |
| Review refused before launch | Check `pi --version`, the exact reviewer version, project trust, current model, Git HEAD, diff size and `/rex tasks`. A Pi binary other than the supported Node CLI is not accepted. |
| Blocked, timed out, lost connection or unconfirmed mutation | Inspect Rex before retrying. A split, paste, interrupt or close might already have happened. Do not assume billing stopped. |
| No verified result | Check for file changes, a different Pi branch/model, a follow-up, focus or ownership changes, a partial transcript or a trust dialog. No result does not mean “no findings”. |
| Cannot finish | Verify the answer was delivered on this branch and the pane is still owned. If uncertain, leave it open. Recovered and handed-off panes are yours to manage. |

## Optional installation and rollback

Use one of the installation sources above. Avoid duplicate sources
or a second Rex context hook. The [Rex skill](https://www.superlogical.com/rex/docs/automate/agent-skill)
teaches the parent CLI commands; managed workflows do not require it.
Use `/rex review` instead of the retired `/code-review` command. Headless
Pi Roam delegation is a separate extension.

To disable Rex, hand off workers and inspect shell tasks. For npm, run
`pi remove npm:@tahabakhit/pi-rex`. For Git, remove the Rex filter but keep
the `extensions` array. Restart Pi. This does not stop
running processes or erase evidence. A one-session trial needs no uninstall.

## Startup

When `REX_BLOCK` or `REX_SESSION` is set, the extension runs this internal Rex command once per session start, including reload and resume:

```sh
rex __internal session-start --agent pi --feature-session-naming=false
```

Pi includes the returned text (including pane and server identifiers) in the model's `<rex>` system prompt section. Empty output or a failed command leaves the prompt alone. The CLI has a two-second timeout; if a Rex upgrade changes the internal command, check it directly and run `/rex refresh`.

No automatic renaming, worktree changes or Remote Control required. Pi handles native status and resume reporting. Native file blocks and atomic layouts were tested on Rex 1.1.0-snapshot.3930 (API 75) with Pi 1.12.0.

In the source checkout, see `packages/pi-rex/docs/architecture.md` for
implementation decisions and `packages/pi-rex/docs/validation.md` for tests,
rollout checks and remaining limitations. These maintainer notes are not
part of the npm archive.

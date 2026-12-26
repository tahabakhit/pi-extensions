# @tahabakhit/pi-compact

Let Pi decide **when** to compact, and use the selected provider's Responses
protocol to store and replay an opaque checkpoint. No new tool or shortcut.
The extension works without a UI, service, other extension, or build step.

## Install and migrate

Use Pi 1.10 (Node 22.19+). From a checkout, try
`pi -e ./packages/pi-compact` or install with
`pi install ./packages/pi-compact`. The independent npm package name is
`@tahabakhit/pi-compact`; these instructions do not assume publication.

First back up important sessions. Remove the previous extension from **all**
discovery paths, including extension bundles and project packages. For a
direct npm installation use `pi remove npm:@narumitw/pi-codex-compact`.
Never load both implementations together. Start a fresh session or resume
with the replacement enabled. The command, settings path, and checkpoint
schema are intentionally compatible. Existing entries and their old package
names are not rewritten. To roll back, switch packages with Pi stopped;
restore backups or branch before compaction to recover original messages.
Removing this package alone does **not** decode or restore history.

Use Pi's `/compact`, automatic compaction, or `/codex-compact` (no arguments).
The latter shows the model and route, settings and **Compact now**. Escape
doesn't compact. Changes already saved remain in effect. RPC with UI reports
the settings path only; print/JSON reject that command, not compaction.

## Settings

Edit `<Pi agent directory>/pi-codex-compact.json` and run `/reload`, or use
the TUI to change presets immediately. No project, environment or Codex TOML
overrides. The absent file is not created until a change is saved.

| Field | Default | Meaning |
| --- | --- | --- |
| enabled | true | Enable remote compaction **and replay** |
| protocol | auto | auto, remote-v2, responses-compact, context-management |
| apiProfiles | {} | File only: map an exact custom API to codex-responses-v1 |
| requestTimeoutMs | 300000 | Per-request timeout, 30000–600000 ms |
| maxRetries | 2 | Transport retries, 0–2 |
| replacementTokenBudget | 64000 | Approximate retained text or maintenance suffix budget, 8000–128000 |
| notifyOnFallback | true | Warn in UI on failed compaction or recovery |
| checkpointRecovery | summarize | summarize or cancel; see below |

Invalid, oversized (>64 KiB) or symlinked files use defaults and are
read-only in the menu. Repair and reload. Saves serialize in the runtime,
preserve unknown fields, reject detected conflicts and use atomic rename
(mode 0600 on Unix); there is no cross-process lock.

### Provider contract and costs

- `auto` uses Remote V2 on `openai-codex-responses`, unary compact on
  `openai-responses` and `azure-openai-responses`, otherwise native Pi.
  For example, `{"apiProfiles":{"my-api":"codex-responses-v1"}}` opts a
  custom API into Codex behavior. This is a compatibility declaration, not
  a probe. Forcing a protocol cannot enable an unrelated API.
- The adapter must support Pi's payload and fetch hooks, SSE and opaque
  replay. Maintenance and recovery also require ordered provider stream
  events. Pi resolves the selected model and credentials. There is no
  protocol hopping or automatic credential switch after a rejection.
- Conversation and system context go to the configured backend. Streaming
  and Codex-profile requests may include active tool schemas. Session
  entries can contain user text, media, model output, opaque state and
  plaintext summaries, not authentication headers. Treat transcripts as
  private. Observed responses and replacement history are bounded at 8 MiB
  each, checkpoint items at 2 MiB. Large media may be dropped and older
  retained text shortened. Oversized maintenance suffixes fail closed.
- **Context Management is experimental.** It makes a separate streaming
  handoff request (1024-token server threshold) with tool use disabled.
  After successful automatic compaction, Pi retries or queued work take
  precedence; otherwise one extra work request per user run can execute
  tools and spend quota. Manual compaction, resume and recovery do not
  initiate that continuation. Other settlement handlers can override it.

### Recovery

Before the first checkpoint, failure yields to Pi's native summarizer.
Afterward, **summarize** first asks the compatible issuer for a tool-free
plaintext handoff. Failure can fall back to native Pi, which cannot decrypt
old context. Both steps may cost quota and **opaque-only history may be
lost**. Choose **cancel** to preserve the checkpoint without that recovery
attempt. Cancellation, invalid checkpoints and unverifiable projection do
not authorize native fallback. Turning off the extension also turns off
replay; use a compatible protocol instead to retain access.

Replay requires the issuing provider ID, API and authorized profile, not
the original model ID. A compatible provider change can request a lossy
plaintext transfer from the issuer; only that summary goes to the new
provider in place of encrypted state. Failed transfer stops the request.
An incompatible API sees the visible marker and recent history only.
If needed, use Pi's tree to branch before the earliest required checkpoint
without branch summarization, or restore your backup.

## Feature decisions and comparison

Source for every row: installed [@narumitw/pi-codex-compact](https://github.com/narumiruna/pi-extensions/tree/main/packages/pi-codex-compact)
**0.56.13** (roadmap snapshot: 0.56.12). Owner for every row:
**@tahabakhit/pi-compact**. The protocol, checkpoint, settings and lifecycle
modules in `src/` adapt Narumi's MIT implementation to preserve wire and
stored-session compatibility, including integrity checks. See [LICENSE](LICENSE).
This package maintains its own source, factory, Pi-native menu and tests;
neither upstream nor its TUI kit is a runtime dependency.

H = [real Pi host](test/host.test.mjs), P = [protocol](test/protocol.test.mjs),
S = [settings/menu](test/settings.test.mjs). H runs unchanged against either
package in isolated homes; P and S are owned implementation checks.

| Observed feature | Decision and rationale | Comparison/check |
| --- | --- | --- |
| /codex-compact route, settings, compact now; RPC path, non-UI rejection | Replace kit with native select dialogs; keep actions and mode gates without extra dependencies | H registration; S native menu |
| No tools, shortcuts or model-facing commands | Preserve; don't change normal tool selection | H V2 read tool; registration inspection |
| Global file, defaults and preset ranges above; session_start reload | Preserve for migration; reject saves that exceed read limit | S defaults, read-only, size; H reload |
| API/profile gating and custom opt-in | Preserve; also block Pi 1.10 google-interactions and Unicode whitespace/control keys so built-ins cannot masquerade as custom APIs | P API gating; S validation; H disabled/unsupported |
| Manual, threshold, overflow via session_before_compact | Preserve Pi scheduling and cut point rather than maintaining a second threshold | H manual and threshold; overflow not induced |
| Lazy Remote V2 with final trigger and bounded SSE | Preserve request and completion validation for Codex | H Codex; P fragmented SSE |
| Unary same-origin /responses/compact, profile field allowlist, usage | Preserve adapter authentication, Azure query and native accounting | H unary; P endpoint and unary |
| Experimental maintenance, checkpoint-first safe suffix | Preserve opt-in and reject unsafe history to avoid executing generated work | H experimental; P maintenance |
| before_agent_start, session_compact, agent_before_settle, session_compact_failed, agent_settled | Preserve single continuation and hidden codex-compact:continue-v1 entry to avoid duplicate work | H threshold repeats; queue interactions not simulated |
| Compaction details v3, legacy v1/v2, summary identity and prefix fingerprints | Preserve old transcripts; update only newly generated package guidance | P legacy; H disk resume |
| context projection and before_provider_request marker replacement | Preserve exact one-marker replay on active branch, across model and protocol changes | P marker; H fork/reload |
| model_select and cross-provider transfer; codex-compact:plaintext-v1 cache | Preserve issuer separation and avoid repeated transfer costs | H compatible and incompatible changes |
| OAuth operation pause, fallback warnings and redaction | Preserve replay without repeating denied operations; reload clears pause | H OAuth; P redaction |
| Native fallback before checkpoint, recovery or cancel afterward | Preserve progress vs. history choice and file metadata | H malformed, summarize, cancel, unsafe recovery |
| Abort, session_tree, model_select and session_shutdown invalidate work/status | Preserve ownership so stale completions cannot publish | H cancellation and reload; navigation race not simulated |
| Upstream research and external live benchmark | Exclude from runtime; not extension features and live checks spend quota | Manifest and pack inspection |

## Verification

Run `npm test` in this directory with the Pi peers installed. For a separate
baseline run set `COMPACT_REFERENCE` to the absolute installed reference
package directory and run `node --test test/host.test.mjs`. The host suite
loads one package through Pi's resource loader, uses synthetic history and
credentials, substitutes HTTP responses and blocks outbound sockets.

Linux, Node 26.15, Pi 1.10.0: all 15 host cases passed separately on the
reference and owned package. Not evidence of hosted entitlement, recall,
real OAuth renewal, Azure/custom backend support, macOS, physical terminal
behavior, or compatibility with other extensions. No live model required.

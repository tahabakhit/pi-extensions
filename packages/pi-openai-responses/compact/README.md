# Compact in @tahabakhit/pi-openai-responses

Let Pi decide **when** to compact, and use the selected provider's Responses
protocol to store and replay an opaque checkpoint. No new tool or shortcut.
The extension works without a UI, service, other extension, or build step.

## Install and migrate

Compact is included in [OpenAI Responses](../README.md). Do not install
a second copy.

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

## Attribution

The protocol, checkpoint, settings and lifecycle modules in `src/` adapt
Narumi’s [pi-codex-compact 0.56.13](https://github.com/narumiruna/pi-extensions/tree/main/packages/pi-codex-compact)
to preserve wire and stored-session compatibility. See [LICENSE](../LICENSE).

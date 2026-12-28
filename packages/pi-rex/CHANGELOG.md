# Changelog

## 0.1.1

- Show the npm package name without `:src` in Pi’s startup list.

## 0.1.0

- Add `/rex propose <files...>` for a tool-free Pi worker to suggest changes to selected files in a clean linked worktree. Verify and display the diff without applying it.
- Add Codemode-only `rex_spawn`, `rex_status` and `rex_stop` for managed reviews. Set `PI_REX_MAX_WORKERS` to 1–8 (default 3). Confirm `/rex stop ID` to interrupt a running Pi, Claude Code, Hax or OpenCode reviewer without closing its pane.
- Manage interactive review panes with `/rex review pi`, `/rex review adversarial` (Claude Code Opus), `/rex review hax` and `/rex review opencode`. Deliver answers to the original branch and support explicit handoff, recovery and confirmed closure.
- Check the Claude Code transcript against the exact launch version (2.1.355 or 2.1.358).
- Block Codex and FreeHand reviews until clean, read-only interactive launches can be verified.
- Add `/rex review` as an extension command independent of the retired `/code-review` prompt. Review locally by default; use Claude Code Opus for `/rex review adversarial`.
- Add `/rex doctor` for live location, Pi status and resume diagnostics.
- Refresh prompt context with `/rex refresh` and explicitly rename a verified tab with `/rex tab [label]`.
- Add tracked shell tasks, TCP listener discovery, a pane picker and shell workspace layouts.
- Check native block support on demand. Open a file browser with `/rex files`, preview a path or selection with `/rex view`, and launch both with `/rex workspace explore`.
- Use atomic splits for supported local servers. Include visible non-shell blocks in `/rex panes` while keeping port inspection terminal-only.
- Add cached Rex session context without automatic naming.

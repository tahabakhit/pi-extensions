# Migrate to the consolidated packages

Before changing registrations, check `pi list`, save a copy of your Pi
settings and keep any local prompt overrides. Remove the old source in
the same scope in which you installed it. Start a fresh session after
changing registrations. Do not enable old and new implementations together.

| Previous package | Replacement |
| --- | --- |
| Local checkout or npm package | Remove the old registration, then select the [Git filter](../README.md#choose-extensions) for each feature you want. |
| Terminal UI | [UI migration](migrate-0.2.md). Use only one footer. |
| pi-agents | Retired. Use [Rex](../packages/pi-rex/README.md) for interactive reviews or [Roam](../packages/pi-roam-agents/README.md) for headless delegation. Neither imports previous jobs. |
| Goal, Plan, BTW | [Flow](../packages/pi-flow/README.md). Keep pi-goal.json, pi-progress.json, pi-plan-mode.json and pi-btw.json. |
| Persistent, Compact | [OpenAI Responses](../packages/pi-openai-responses/README.md). Keep pi-codex-compact.json. Back up sessions before switching: opaque checkpoints need a compatible reader. |
| Progress | Flow includes `/progress` and `update_progress`. For progress without Goal tools, load [only the module](../packages/pi-flow/goal/PROGRESS.md). Keep pi-progress.json. |

Follow the [Git install](../README.md#install-from-github) once per Pi profile.
For Flow and OpenAI Responses together, set the package's extension filter to
`["packages/pi-flow/**", "packages/pi-openai-responses/**"]`. In a fresh
session, check `/flow` and `/openai status`. Omit either filter if you do not
need that extension. Don't delete the whole array: that enables every extension.

## Native templates

The templates moved to [tahabakhit/skills](https://github.com/tahabakhit/skills/blob/main/docs/prompts.md).
You can use them without installing a skill or extension.

1. Keep any local edits. If your Pi settings list this checkout's old
   `prompts/` directory, replace just that entry with the absolute path of
   `prompts/` in your `skills` checkout. Alternatively, copy individual
   templates into `~/.pi/agent/prompts/`. Avoid loading two copies of a name.
2. The old `/code-review` wrapper was retired, not moved. For a local
   review use `/review-change`; add `--staged` for the index only. Check for
   personal edits before removing an old `code-review.md` copy.
3. Run `/reload` and check slash completion. If you use
   [Instructions](../packages/pi-instructions/README.md), reselect a mode
   after its file moves. Saved modes match both name and path.

Instructions uses Pi's loaded prompts rather than the legacy modes and
snippets directories. Move custom templates into a native prompt directory.
Automatic project learning is not restored.

## Rex reviews

[Rex for Pi](../packages/pi-rex/README.md#code-review) provides `/rex review`
for local and interactive independent reviews. It is an extension command,
not a template. A local review does not need a Rex pane. Use
`/rex review pi --staged` for a separate, managed Pi worker. See the
[trial and rollout checks](../packages/pi-rex/docs/validation.md) before
changing registrations. A checkout update alone does not migrate settings.

## Roll back

Restore the previous settings and corresponding source revision. For a Git
install, pin the last known good commit and run the targeted update. Start
a fresh session and check `pi list` before resuming a session with remote
checkpoints.

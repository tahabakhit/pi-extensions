# Migrate to the consolidated packages

Before changing registrations, check `pi list`, save a copy of your Pi
settings and keep any local prompt overrides. Remove the old source in
the same scope in which you installed it. Start a fresh session after
changing registrations. Do not enable old and new implementations together.

| Previous package | Replacement |
| --- | --- |
| Progress | Goal 0.3 includes `/progress` and `update_progress`. For progress without Goal tools, load [only the module](../packages/pi-goal/PROGRESS.md). Keep pi-progress.json. |
| Finish | Use `/verify <task>` for a verification request or explicitly start a Goal for automatic continuation. No automatic follow-up based on a promise in prose. |
| Instructions | Native templates below. Use your existing skills for research, code review and delegation. |
| Gateway | [Upstream Aperture](https://github.com/aliou/pi-ts-aperture) for models and MCP. Check `/aperture:settings` before removing Gateway. Remote skill filtering is **not** replaced; keep the old version if you depend on it. |
| Delivery | `/review-change [comparison]` asks for read-only review. This is guidance, not a permission boundary. |
| Frame | [Pi UI](migrate-0.2.md). |
| Legacy agents | [Roam Agents](../packages/pi-roam-agents/README.md) for delegation, not a replacement for terminal panes, shell jobs or inherited permissions. |

## Native templates

Add the absolute path of this checkout's [prompts](../prompts/) directory
to the `prompts` array in Pi settings, preserving existing entries. Or copy
selected Markdown files into `~/.pi/agent/prompts/` without overwriting
your files. Run `/reload` and check slash completion.

- `/writing`, `/plain`, `/explanatory`, `/mentor`: writing and teaching.
- `/onboard`, `/plan-interview`, `/biases`: investigation and decisions.
- `/verify`, `/review-change`, `/record`: verification, review and handoff.

Pass the request after the command, e.g. `/writing Shorten the introduction`.
These expand once. No Alt+S menu, sticky mode, automatic project learning,
background delegation or new write permissions. Existing learning files,
custom modes, snippets and Gateway configuration are not deleted or imported.

## Roll back

The [previous public tree](https://github.com/tahabakhit/pi-packages/tree/7470098)
contains the standalone packages. Check it out separately, restore the previous
registrations and remove any new prompt paths. Use a new session and verify
`pi list` before resuming work. Do not load both Progress registrations.

# Pi extensions

Independent extensions for Pi. Cloning this repository does not install or enable anything; pick the package you want. The workspace root is not an installable Pi bundle.

| Package | What it does |
| --- | --- |
| [Gateway](packages/pi-gateway/README.md) | Aperture models, deferred MCP tools and selected skills |
| [Roam agents](packages/pi-roam-agents/README.md) | Delegate from Pi CLI to private Pi Roam sessions (Codemode) |
| [Rex](packages/pi-rex/README.md) | Add Rex pane context without automatic session naming |
| [Finish](packages/pi-finish/README.md) | One extra turn to verify edits or act on a closing promise |
| [Persistent](packages/pi-persistent/README.md) | Opt in to persistent Codex reasoning for one task |
| [Goal](packages/pi-goal/README.md) | Persistent `/goal` with bounded continuations |
| [UI](packages/pi-ui/README.md) | Single statusline, compact tool calls, charts and transcript timestamps |
| [Instructions](packages/pi-instructions/README.md) | Switch session modes and toggle message snippets |
| [BTW](packages/pi-btw/README.md) | Side questions with `/btw` |
| [Compact](packages/pi-compact/README.md) | Provider checkpoints and `/codex-compact` |
| [Plan](packages/pi-plan/README.md) | Read-only `/plan` workflow |
| [Progress](packages/pi-progress/README.md) | Branch-local `/progress` |

## Install one extension

Use Node 24 and Pi. Start from source while a package is awaiting its first npm release:

```sh
gh repo clone tahabakhit/pi-packages
cd pi-packages
npm ci --ignore-scripts --no-audit --no-fund
pi -ne -e "$PWD/packages/pi-ui"
```

Try a completed tool call and expand it with Ctrl+O. To keep the extension,
run `pi install "$PWD/packages/pi-ui"` and keep the checkout in place.
For packages available in the registry, use `pi install npm:@tahabakhit/pi-ui`
instead. Check `pi list`, then start a fresh session. To uninstall, run
`pi remove` with the same source. Do not register both sources.

- UI replaces Terminal UI. Use one footer and timestamp writer. See the [migration guide](docs/migrate-0.2.md).
- Finish adds a verification turn. Goal manages a longer objective. If using both, load Finish first. Never load two versions of Goal.
- Persistent, Goal and detached Roam reports can consume additional quota. Roam requires a separate [server plugin](roam/cli-workers/README.md) and does not inherit CLI restrictions.
- Use Pi's AGENTS.md for standing instructions and a review skill for occasional reviews. Neither needs an always-on extension.

## Develop

With Node 24, Python 3, jq, Git, tar and shasum, run the following after `npm ci`:

```sh
sh tests/offline.sh
node test/workflow-smoke.mjs node_modules/@earendil-works/pi-coding-agent
```

CI checks Pi 1.10.0 and 1.12.0. Tests use isolated homes and offline provider fixtures.
See [release checks](docs/releasing.md) for packaging and publication.
Preserve each package's license and attribution.

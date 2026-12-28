# Pi extensions

Choose extensions for the [Pi](https://pi.dev) coding agent. Pi manages one
Git checkout per profile. No separate clone, build step or npm release needed.

## Install from GitHub

Use Git and the Node version of Pi (tested with Node 24 and Pi 1.11.0 and
1.12.0). Review the source before installing: extensions run as your user.
Back up your settings and remove [older registrations](docs/consolidation.md)
for the same features first.

In `~/.pi/agent/settings.json`, add the following configuration. If you
already have a `packages` array, append only the object inside it.
This example gives an interactive terminal the UI, prompt controls and Rex,
without Roam or autonomous goals.

```json
{
  "packages": [
    {
      "source": "git:github.com/tahabakhit/pi-extensions",
      "extensions": [
        "packages/pi-ui/**",
        "packages/pi-instructions/**",
        "packages/pi-rex/**"
      ]
    }
  ]
}
```

Keep only the entries you need. For a **headless Roam** profile, replace
the array of extension patterns with `["packages/pi-roam-agents/**"]`
and [set up the server plugin](packages/pi-roam-agents/README.md#install).
Do not add a second entry for the same repository. Omitting `extensions` or
running an unfiltered `pi install` enables **all six**. An empty array enables none.

```sh
pi update git:github.com/tahabakhit/pi-extensions
pi list
```

Check for `pi-extensions (filtered)` and its install path. In a new session
inside Rex, check the footer, `/mode` and `/rex doctor`. These checks need
no model turn. UI may check the active provider's quota.

### Moving from `pi-packages`

Change the existing Git source to `git:github.com/tahabakhit/pi-extensions`
and keep its filters. Do not add a second entry. Run the update command above.
Pi uses a new checkout for the new name. If you installed the Roam server
plugin, [switch its source](packages/pi-roam-agents/README.md#changing-checkouts)
before retiring the old checkout.

## Choose extensions

| Filter | What it adds |
| --- | --- |
| `packages/pi-ui/**` | [UI](packages/pi-ui/README.md): a footer, compact tool calls, charts and timestamps. Use only one footer. |
| `packages/pi-instructions/**` | [Instructions](packages/pi-instructions/README.md): use native prompts as modes or stack snippets with Alt+S. |
| `packages/pi-rex/**` | [Rex](packages/pi-rex/README.md): interactive workers, code reviews, file panes and patch previews. |
| `packages/pi-roam-agents/**` | [Roam agents](packages/pi-roam-agents/README.md): delegate via Codemode to a separate Roam session with its own permissions. |
| `packages/pi-flow/**` | [Flow](packages/pi-flow/README.md): plans, objectives, progress and side questions. Goals can edit files and consume quota. |
| `packages/pi-openai-responses/**` | [OpenAI Responses](packages/pi-openai-responses/README.md): reasoning, output controls and remote compaction. |

[Prompt templates](https://github.com/tahabakhit/skills/blob/main/docs/prompts.md)
are separate. Other harnesses do not load Pi extensions; Rex can open
supported harnesses in their own terminals.

## Update or remove

Repeat the update command to follow the default branch. For reproducible
installs, append `@<commit>` to the Git source and use that same source in
commands. Change the pin explicitly to upgrade. Check `pi list` after changes.

Remove one pattern to disable that extension. Before removing the whole
source, hand off workers and remove any Roam server plugin installed from
this checkout. Then use `pi remove git:github.com/tahabakhit/pi-extensions`
and restart Pi. Removing a package does not stop external jobs.

## Develop

Use Node 24, Python 3, jq, Git, tar and shasum. From the repository root:

```sh
npm ci --ignore-scripts --no-audit --no-fund
sh tests/offline.sh
node test/workflow-smoke.mjs node_modules/@earendil-works/pi-coding-agent
```

To test one extension without registering it, run `pi -ne -e ./packages/pi-ui`.
See [release checks](docs/releasing.md) before publishing. Preserve each
package's license and attribution.

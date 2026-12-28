# Pi extensions

Choose individual extensions for the [Pi coding agent](https://pi.dev).
Tested with Node 24 and Pi 1.11.0 and 1.12.0. Extensions run as your user.
Review the source and [migration notes](docs/consolidation.md) first.

## Install from npm

**First release pending.** Use the [Git install](#install-from-github)
until the versions you want are published. Check the scope, version and
repository before installing. These are the commands for an interactive
profile once the packages are available:

```sh
pi install npm:@tahabakhit/pi-ui
pi install npm:@tahabakhit/pi-instructions
pi install npm:@tahabakhit/pi-rex
pi list
```

Use only the packages you need. For a headless Roam host, install
`npm:@tahabakhit/pi-roam-agents` and [register its server plugin](packages/pi-roam-agents/README.md#install).
For the other extensions, see the [package list](#choose-extensions).

**Switching from Git:** verify the npm releases first. Back up your settings.
Remove only the matching Git filters before enabling the npm packages. If
switching the entire profile, remove the Git registration instead. Never
leave a Git package with no `extensions` key: that enables every extension.
For Roam, [switch the server source](packages/pi-roam-agents/README.md#changing-checkouts)
before deleting its previous directory. Restart Pi and check `pi list`.

## Install from GitHub

**Existing Roam users:** the plugin has moved. Before `pi update`, follow
[the server migration](packages/pi-roam-agents/README.md#changing-checkouts)
so Roam does not lose the folder it loads.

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

| npm source | Git filter | What it adds |
| --- | --- | --- |
| `npm:@tahabakhit/pi-ui` | `packages/pi-ui/**` | [UI](packages/pi-ui/README.md): a footer, compact tool calls, charts and timestamps. Use only one footer. |
| `npm:@tahabakhit/pi-instructions` | `packages/pi-instructions/**` | [Instructions](packages/pi-instructions/README.md): use native prompts as modes or stack snippets with Alt+S. |
| `npm:@tahabakhit/pi-rex` | `packages/pi-rex/**` | [Rex](packages/pi-rex/README.md): interactive workers, code reviews, file panes and patch previews. |
| `npm:@tahabakhit/pi-roam-agents` | `packages/pi-roam-agents/**` | [Roam agents](packages/pi-roam-agents/README.md): delegate via Codemode to a separate Roam session with its own permissions. |
| `npm:@tahabakhit/pi-flow` | `packages/pi-flow/**` | [Flow](packages/pi-flow/README.md): plans, objectives, progress and side questions. Goals can edit files and consume quota. |
| `npm:@tahabakhit/pi-openai-responses` | `packages/pi-openai-responses/**` | [OpenAI Responses](packages/pi-openai-responses/README.md): reasoning, output controls and remote compaction. |

[Prompt templates](https://github.com/tahabakhit/skills/blob/main/docs/prompts.md)
are separate. Other harnesses do not load Pi extensions; Rex can open
supported harnesses in their own terminals.

## Update or remove

For npm, use `pi update npm:@tahabakhit/pi-ui` or `pi remove npm:@tahabakhit/pi-ui`
with the installed package name. Append `@<version>` to the source when
installing to pin an exact release.

For Git, repeat the update command to follow the default branch. For reproducible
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

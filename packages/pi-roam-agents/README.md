# Pi Roam agents

Delegate from Pi CLI to a separate private Roam session per worker. The session is visible in Roam as **CLI · name · id**. This adapter calls Roam's session worker directly, not a coordinator model or a subagent tab inside a shared Roam session.

## What runs where

- **Pi CLI** loads `src/index.js` and registers `/agents`. It does not load
  the server code or start Roam.
- **Pi Roam** loads the [worker plugin](server/README.md) from `server/`.
  It provides the `cli-workers` command on the local owner socket and manages
  worker sessions. Installing Roam alone does not add this command.

In a trusted project, Pi checks for the matching plugin at session start.
The local ping has a 750 ms deadline, sends no task and does not query a
provider. The five `roam__*` tools stay hidden if the plugin is unavailable.
Pi rechecks before each turn with visible tools and before sending work.
Run `/agents check` to reconnect after starting or upgrading Roam. This also
checks the model and login without starting a worker. Rex needs neither part.

## Install

Use Pi CLI with Codemode and a running default Roam instance on the same
Mac or Linux host. The worker needs GPT-6.3 Astra offered at Global through
ChatGPT OAuth. The CLI and plugin are distributed together but registered
separately. Use a dedicated headless profile if you do not want Roam tools
in interactive sessions.

1. After npm publication, run `pi install npm:@tahabakhit/pi-roam-agents`.
   For [Git installs](https://github.com/tahabakhit/pi-extensions#install-from-github),
   select only `packages/pi-roam-agents/**`. Run `pi list`.
2. In the package directory shown by `pi list` (for Git, enter
   `packages/pi-roam-agents` inside the checkout), run:

   ```sh
   pi-roam plugin install "$PWD/server"
   pi-roam plugin list
   ```

3. Check for `tahabakhit.workers`. In a new Pi session run `/agents check`.
   Expect version 1, gpt-6.3-astra and oauth. If the plugin is unavailable,
   check `pi-roam plugin sources` and verify that it points to this version.

### Changing checkouts

The former plugin folder was `roam/cli-workers` at the repository root.
Before updating a checkout that still supplies that folder, wait for active
workers to finish, record the old version and check `pi-roam plugin sources`.
Run `pi-roam plugin remove "$old_plugin_folder"` with the exact old path.
This stops the plugin but keeps worker data. Update Pi’s package and install
the new `server/` folder as above. Do not register both copies.

If installation fails, inspect the registered sources before restoring
the previous package and plugin. The plugin name, command and worker data
directory have not changed.

## Use

Ask Pi to delegate an independent task. In Codemode:

```js
return await tools.roam__spawn({name: "review", task: "Review the current diff. Report risks; do not edit."})
```

Use `roam__send({name, message})` to continue the same worker or steer it mid-run. Both calls wait by default. With `wait: false`, the adapter reports the result to the active parent as a follow-up, which may start another model turn. Use `roam__status({name, wait: true})` to wait again.

- `/agents` lists known workers and their last observed states on the current branch.
- `/agents status review` fetches the latest result. Idle without an answer is not success: inspect the session in Roam.
- `/agents stop review` requests cancellation in Roam. Interrupting a CLI wait, switching sessions or reloading only stops observation, not the remote worker. Check status after resuming. If a send is unconfirmed, status may include the previous answer under `previous`. That is not a reply to the new request. Inspect Roam before retrying.
- Archive finished sessions in Roam. Names are reserved within the parent branch. A fork with a new Pi session ID does not adopt existing workers.

## Boundaries

Workers start in the current trusted folder, on This device, at medium thinking. They share the filesystem but not the parent's conversation, Pi CLI permission hooks, tool restrictions or plan mode. A read-only prompt is not enforcement. Use only for tasks authorized under the Roam worker's permissions. Workers consume Roam's own subscription quota; the adapter neither transfers CLI credentials nor falls back to API keys when creating sessions.

The [server plugin](server/README.md) accepts local owner-socket commands. It keeps the session mapping in the default Roam data directory under `cli-workers/`. Pi stores handles, not a second worker transcript; tasks and reports may appear in both products' histories. This adapter does not provide Rex panes, background shell jobs, roles, or a CLI timeout on Roam execution.

Before uninstalling, stop active workers and run `pi-roam plugin remove "$PWD/server"`
from the same package directory. Then remove the Pi registration and restart.
Removing the bridge does not erase Roam sessions.

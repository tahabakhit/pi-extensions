# Pi Roam agents

Delegate from Pi CLI to a separate private Roam session per worker. The session is visible in Roam as **CLI · name · id**. This adapter calls Roam's session worker directly, not a coordinator model or a subagent tab inside a shared Roam session.

## What runs where

- **Pi CLI** loads this extension. It registers `/agents` and the `roam__*`
  tools without starting Roam or installing server code.
- **Pi Roam** loads [the worker plugin](../../roam/cli-workers/README.md).
  It provides the `cli-workers` command on Roam’s local owner socket and
  manages the worker sessions. Stock Roam alone does not provide this command.

Both run on the same machine. Use `/agents check` to test the connection
and model availability before delegating. Rex does not need this plugin.

## Install

[Install from GitHub](https://github.com/tahabakhit/pi-extensions#install-from-github) with the filter `packages/pi-roam-agents/**`.
Use a separate profile for headless delegation. The retired `pi-agents`
package is not required.

You also need Pi CLI and Pi Roam (tested with 1.12.0), Codemode, a running default Roam
instance on macOS or Linux, and GPT-6.3 Astra offered at Global through
ChatGPT OAuth. Install the **server plugin** separately on the Roam host.
Use the Git checkout shown by `pi list` on that host, not a development
checkout. From its root:

```sh
pi-roam plugin install "$PWD/roam/cli-workers"
pi-roam plugin list
```

Check for `tahabakhit.workers`. Start a fresh Pi session and run
`/agents check`. Expect version 1, gpt-6.3-astra and oauth. This check
does not start an agent.

### Changing checkouts

Wait for workers to finish. Check `pi-roam plugin sources` for the current
folder. Removing the source stops the plugin but keeps its data. Run
`pi-roam plugin remove "$old_checkout/roam/cli-workers"` with `old_checkout`
set to the old repository root. Repeat the install steps from the new checkout
and verify `/agents check`. If installation fails, inspect the registered
sources before reinstalling the original folder. Do not register both copies.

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

The [server plugin](../../roam/cli-workers) accepts local owner-socket commands. It keeps the session mapping in the default Roam data directory under `cli-workers/`. Pi stores handles, not a second worker transcript; tasks and reports may appear in both products' histories. This adapter does not provide Rex panes, background shell jobs, roles, or a CLI timeout on Roam execution.

Stop active workers before uninstalling. From the same checkout root,
run `pi-roam plugin remove "$PWD/roam/cli-workers"` before removing the
checkout. Remove the Roam filter from the Pi profile and restart. Removing
the bridge does not erase Roam sessions.

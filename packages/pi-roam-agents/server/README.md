# Pi CLI workers

Server plugin for [Pi Roam agents](../README.md). Requires Pi Roam on macOS or Linux.
Install from this folder with `pi-roam plugin install "$PWD"`.
Check for `tahabakhit.workers` in `pi-roam plugin list`.

Only Roam loads this folder. The CLI checks its version with a local ping that
does not create sessions or look up providers. The command uses the local Roam owner socket, not a public HTTP endpoint.
Delegated tasks run under Roam permissions and use Roam's own model provider.

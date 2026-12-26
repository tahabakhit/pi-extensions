# Pi CLI workers

Server half of the Pi CLI adapter. Requires Pi Roam 1.11 on macOS or Linux.
Install from this folder with `pi-roam plugin install "$PWD"`.
Check for `tahabakhit.workers` in `pi-roam plugin list`.

The command uses the local Roam owner socket, not a public HTTP endpoint.
Delegated tasks run under Roam permissions and use Roam's own model provider.

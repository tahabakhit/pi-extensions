# Rex for Pi

Adds the [Rex session-start context](https://www.superlogical.com/rex/docs/automate/agent-skill) to Pi. The Rex skill teaches commands; this extension tells Pi which pane it is in.

From the repository root:

```sh
rex skill setup --agent pi  # skip if the skill is already installed
pi install "$PWD/packages/pi-rex"
```

Start Pi inside Rex or run `/reload`. To try it without installing, use `pi -e "$PWD/packages/pi-rex"` instead. Do not load another Rex context hook alongside it.

When `REX_BLOCK` or `REX_SESSION` is set, the extension runs this internal Rex command once per session start, including reload and resume:

```sh
rex __internal session-start --agent pi --feature-session-naming=false
```

Pi includes the returned text (including pane and server identifiers) in the model's `<rex>` system prompt section. Empty output or a failed command leaves the prompt alone. The CLI has a two-second timeout; if a Rex upgrade changes the internal command, check it directly and run `/reload`.

No extra model calls, automatic renaming, activity reporting, worktree changes or Remote Control required. Tested with Pi 1.11.0 and Rex 1.0.1.

# Pi finish

Give Pi one extra turn to check outstanding edits or act on a closing promise.

From the pi-packages checkout:

```sh
pi -ne -e ./packages/pi-finish
pi install ./packages/pi-finish
```

## What triggers a follow-up

Finish can ask for one extra turn per user prompt when Pi has unchecked
edits or ends with a promise to act. With `pi-goal`, load Finish first to
give verification the first chance to continue the run.

A recognized shell check, such as `npm test`, `go test`, or `git diff --check`, covers only file revisions that existed when the check began. Inspection commands and shell expressions that can mask failure leave edits pending. Finish uses this heuristic to ask for evidence. It cannot establish what a check covered.

For example, if Pi runs `npm test` and then edits the same file again,
the earlier test leaves the newer edit unchecked.

The package works on its own; the Pi Config profile is not required.

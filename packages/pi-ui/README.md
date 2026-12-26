# Pi UI

One statusline and compact tool calls for Pi 1.10+. Uses your active Pi theme,
including the default system palette. No settings file, font, prompt instructions,
new tools or runtime dependencies beyond the Pi host.

Try it for one session from this checkout, then install only if you want it:

```sh
pi -ne -e ./packages/pi-ui
pi install "$PWD/packages/pi-ui"
```

Use **one** footer and timestamp writer. Remove Terminal UI, Frame or other
replacements before enabling this package permanently. The new local package
is `@tahabakhit/pi-ui`; it is not an automatic upgrade of the old npm name.

## What changes

- **› You** and **◆ Pi** mark the start of prompts and replies in distinct
  theme colors. Labels appear only in the transcript, not in saved messages
  or model context. Thinking and tool output retain their own formatting.
- The footer shows the directory, branch, extension statuses, model, thinking
  level and context used. Narrow panes prioritize the model and context. `?`
  means unknown. A branch `*` means Git reported changes in a trusted project
  on mount, branch change or agent settlement. No polling; a missing marker
  is not proof of a clean working tree.
- The active backend’s remaining quota or balance appears automatically below
  the model. Pi UI checks the provider using your Pi login on startup, backend
  changes and after settled turns (at most once a minute on the same backend).
  No idle polling or other CLI logins. Unsupported or unavailable data is omitted.
  Remaining quota turns warning at 20% and error at 10%. `/usage` is optional.
- Read, edit, write, bash, grep, find and ls show the operation and target,
  with a check on success, a pending indicator or the first line of an error.
  Use Pi's expand action (Ctrl+O by default) for the native completed result,
  including diffs. A check means the tool succeeded, not that tests passed.
- Local times follow user messages and final settled replies; elapsed time
  appears on completion. Legacy `pi-stamp` and `statusline-stamp` entries
  still render. Aborted and failed replies do not get completion stamps.
- Pi owns the editor, message layout, selection, shortcuts and Mermaid. Its
  `markdown.mermaid` setting still controls diagram rendering.

## Inline bar charts

A completed assistant message can include this fenced block:

````markdown
```chart
type: bar
title: Median latency (ms)
data:
Before 168
After 42
```
````

`type: bar` and `title:` are optional. Use `data:` followed by 1–12 labels
with nonnegative decimal values. While streaming, or if the block is invalid,
too large or too wide, the source stays visible. Rendering changes neither
session text nor model context. Ask explicitly for this format when needed.

## Offline checks

From the repository root after installing the locked development dependencies:

```sh
npm test -w @tahabakhit/pi-ui
node test/host-smoke.mjs node_modules/@earendil-works/pi-coding-agent packages/pi-ui
python3 tests/ui-pty.py packages/pi-ui
```

# Pi Instructions

`@tahabakhit/pi-instructions` provides two controls: `/mode` for persistent system instructions and `/snippets` (Alt+S) for text added to one or more messages. They work independently.

From the pi-packages checkout:

```sh
pi -ne -e ./packages/pi-instructions
pi install ./packages/pi-instructions
```

## Message snippets

Press Alt+S or run `/snippets`. Each snippet cycles through three states with Enter or Space:

- `off`
- `next`: added to your next message, then turned off
- `session`: added to every message until you turn it off or start a new session

Changes apply as you make them. Press Esc to close the menu. Active snippets show above the editor, `↑` for text added before your message and `↓` for text added after it. Snippets on for the whole session carry a `*`.

When you send a message, Pi receives the prepended snippets, then your text, then the appended snippets, separated by blank lines.

Set a snippet by its filename without `.md` using `/snippets <filename> [next|session|off]`.
For example, type `/snippets writing` before sending a draft to edit.
The command defaults to `next` and also works with an RPC client.
Use `/snippets writing session` for a series of drafts, then
`/snippets writing off` when you finish.

## Write your own

Put Markdown files in `~/.pi/agent/snippets/`. A file with the same name as a bundled snippet replaces it. Files are read again each time the menu opens or a message is sent, so edits apply without `/reload`.

```markdown
---
name: Security pass
description: Check for secrets and unsafe input handling
placement: append
order: 20
---
Before finishing, check the change for committed secrets and for input that reaches a shell, a query or a file path unchecked.
```

| Field | Default | Meaning |
| --- | --- | --- |
| `name` | filename without `.md` | Label in the menu and above the editor |
| `description` | none | Shown under the selected snippet |
| `placement` | `append` | `prepend` puts the text before your message, `append` after it |
| `order` | `9999` | Sort order within its placement, then by name |

A file without frontmatter or without a body is skipped, and Pi shows a warning naming it.

## Bundled snippets

The bundled snippets describe how to work, not which tool to use. "Orchestrate" and "Independent review" tell the agent to use whatever delegation mechanism the session provides, such as an orchestration skill or a subagent tool, and to say so when none exists. Replace any of them with your own wording by adding a file with the same name.

| File | Placement | Asks the agent to |
| --- | --- | --- |
| `onboard.md` | prepend | Catch up on handoff notes, docs, issues and recent commits first |
| `plan-interview.md` | prepend | Investigate, then ask decisions until you agree on a plan |
| `research.md` | prepend | Ground the answer in current docs, source and community evidence |
| `orchestrate.md` | prepend | Split the work across separate agents and coordinate them |
| `autonomous.md` | prepend | Finish without check-ins, stopping only for irreversible or out-of-scope choices |
| `author-defaults.md` | prepend | Use tools as their authors document them |
| `verify.md` | append | Show the behavior working end to end |
| `independent-review.md` | append | Have a different agent and model review the finished work |
| `biases.md` | append | Name the criteria, trade-offs and biases behind a recommendation |
| `plain.md` | append | Explain plainly with short sentences |
| `writing.md` | append | Write or revise prose for its intended reader while preserving meaning and voice |
| `record.md` | append | Record decisions and next steps for a later session |

## Boundaries

Snippets change only text you type or that an RPC client sends. Messages other extensions inject, such as results returned from a delegated agent, pass through unchanged and do not use up a `next` toggle. Slash commands also pass through, because Pi expands them after this hook and added text would become their arguments.

The menu opens only in the interactive terminal. RPC clients can set a toggle by filename. Snippet toggles are temporary. Mode choices are stored separately in the session. The extension adds no tools, network access or external processes.

Node 22 or newer is required. Offline Pi 1.10.0 RPC tests verify that mode selection changes the system prompt and
that the writing snippet applies once and leaves the following message alone.

## Session modes

Use `/mode` to choose one persistent instruction set, `/mode mentor` to
select it directly, and `/mode off` to stop applying it on the next run.
Unlike snippets, a mode contributes to the system prompt, not your messages.
It applies to expanded prompts too. The picker marks the current choice and the footer shows the active name.

Two modes are bundled, both off by default:

- `/mode mentor` guides you through the work and enables [project learning records](#optional-project-learning-records).
- `/mode explanatory` explains decisions while doing requested work, without learning records.

Add plain Markdown files to `~/.pi/agent/modes/`. A same-named personal file
replaces the bundled mode completely, including any learning directive. Remove
that override and reselect the mode to return to the bundled version. Reselect
a mode after editing it to refresh its text.

Use lowercase letters, digits, underscores and hyphens, starting with a letter
or digit. The name `off` is reserved. Only regular files are loaded.

Pi records the selected name on the current branch. Reload, resume and tree
navigation restore it from the local file. Missing or empty files warn and
restore as off. New sessions start off. Compaction does not clear a mode.
Prompt text can appear in Pi's saved system messages. Don't include secrets.
Modes guide model behavior; they do not enforce permissions or erase history.

### Optional project learning records

The bundled Mentor already opts in. To opt in a custom mode, start its file with:

```markdown
<!-- pi:project-learning -->
Teach one step at a time. Let me do the exercise.
```

In a trusted project, `/mode mentor` creates `.agents/learning/` at the nearest
Git root or, outside Git, the session working directory. Home and filesystem
roots are skipped. A nested `.gitignore` ignores new records, not files already
tracked. Existing notes are preserved. All sessions and branches in the same
working tree share the files. `/mode off` stops loading them without deleting them.

The extension asks the model to update `current.md`, `progress.md` and `profile.md`
at milestones using its existing file tools, and to summarize completed lessons
in `lessons/`. Progress notes can include how much help was needed and evidence
of retention over time or transfer to an unfamiliar problem. These are observations,
not mandatory levels. This is not an automatic transcript or a guaranteed save. Each run
refreshes up to 2,000 characters per summary as transient model context, not system
instructions. Long summaries keep the beginning and end, with a marker for the
omitted middle. Lessons are not automatically loaded. Keep secrets out of the notes:
they can reach the model and file tools can leave content in the session history.
If records are unavailable, the mode still works without them.

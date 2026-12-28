# @tahabakhit/pi-flow

After publication: `pi install npm:@tahabakhit/pi-flow`.
For [Git installs](https://github.com/tahabakhit/pi-extensions#install-from-github), select `packages/pi-flow/**`.

Use **/flow** for the current plan phase, goal, limits, checklist and next action. No provider extension required.

- [Plan](plan/README.md): `/plan <request>` starts read-only planning. Review and edit, then use `/plan implement` for ordinary work or `/plan save` followed by `/goal --from-plan` for a separately confirmed objective.
- [Goal](goal/README.md): `/goal <objective>` starts work immediately. Automatic turns can cost money and change files. Use `/goal pause`, `/goal resume` or `/goal clear`. A restored session does not silently restart work.
- [Progress](goal/PROGRESS.md): `/progress` manages a passive checklist. Reporting steps does not extend a goal or verify it.
- [BTW](btw/README.md): `/btw <question>` opens a separate, tool-free TUI conversation. It can send context to the provider and incur additional usage. Answers are not sent back to the main task automatically.

By default, a goal pauses at 25 automatic responses or 3 turns without successful work. For longer tasks, set `"profile": "autonomous"` in the agent directory's `pi-goal.json` and reload before starting. This raises the limits to 100 and 5; explicit continuation limits still win. These are response limits, not spending caps.

Remove previous Goal, Plan and BTW registrations before installing Flow. Keep existing settings and branch history. Do not also load standalone Progress.

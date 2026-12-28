# Persistent in @tahabakhit/pi-openai-responses

Request persistent reasoning for **one** Codex task in Pi. This can consume
substantial ChatGPT quota. It is not a scheduler and does not run after Pi exits.

Select a supported openai-codex model, then run `/persistent on` while idle.
Check `/persistent status` and send the task. Steering stays in that task;
a separate queued user follow-up returns to normal reasoning. Use
`/persistent off` to disarm or stop the active run.

Visible custom requests in the TUI ask whether to use persistent reasoning.
The dialog shows the message type, not a verified sender.
The default choice, Escape and a 10-second timeout all run the request normally
and leave the next user task armed. Hidden notifications and prompts issued via
`sendUserMessage` do not consume the armed task.

The local Codex CLI model catalog must advertise persistent effort, mid-turn
updates and a positive time budget. Refresh the catalog with Codex CLI if
Pi reports it unavailable. The extension reads models_cache.json under
CODEX_HOME (default ~/.codex), not Codex credentials. A local capability
flag does not guarantee provider access.

The local preset is `persistent`. Like [Codex 0.179.0](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/protocol/src/openai_models/reasoning_effort.rs#L36-L37),
the extension sends `disabled` for that preset in Responses requests and
effort updates. This is not the command to turn off the mode; use
`/persistent off` for that.

Allow clock__curr_time and Pi's structured system prompt. The extension
uses the catalog deadline capped at 24 hours. It does not grant permissions
or guarantee that work will continue until the deadline. Check for ongoing
external jobs after stopping. Provider requests and replay are tested with
an offline response fixture, not a live subscription.

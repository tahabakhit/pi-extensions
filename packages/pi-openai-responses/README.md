# @tahabakhit/pi-openai-responses

After publication: `pi install npm:@tahabakhit/pi-openai-responses`.
For [Git installs](https://github.com/tahabakhit/pi-extensions#install-from-github), select `packages/pi-openai-responses/**`.
Remove previous Compact and Persistent registrations first. No workflow extension required.

- [Compaction](compact/README.md): Pi schedules compaction. Use `/codex-compact` to inspect the route and settings. Existing `pi-codex-compact.json` and checkpoint formats are retained. Back up sessions before switching.
- [Persistent reasoning](persistent/README.md): `/persistent on` arms one eligible Codex task. Visible custom launches in the TUI ask for approval. The default and a 10-second timeout run normally and keep the next task armed. Hidden notifications and extension-issued user prompts do not consume it. Use `/persistent off` to disarm or stop. This can use substantial quota.
- **Output controls:** `/openai status` reports available overrides. No overrides are enabled by default. Changes are in memory; model changes, branch navigation and session teardown reset them.

## Output controls

`/openai verbosity low|medium|high|default` adjusts Responses text verbosity, not reasoning effort. Supported on the direct Codex route when the local catalog advertises verbosity, and the direct public GPT-5, GPT-5 mini, GPT-5 nano and [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4/) routes.

For those public models and GPT-4.1, mini and nano, request strict JSON for the next user task:

```text
/openai format {"type":"object","properties":{"ok":{"type":"boolean"}},"required":["ok"],"additionalProperties":false}
```

Send the question separately. A later user message (including steering) clears the active format. Custom launches and extension-issued prompts do not consume a pending schema. Existing provider formats take precedence. Use `/openai format off` to cancel or `/openai reset` to clear both overrides. Only the root object shape is checked locally; the provider can reject unsupported schemas. Do not put secrets in schemas.

## Provider review

The [Responses reference](https://developers.openai.com/api/reference/resources/responses/methods/create/) specifies `text.format` and `text.verbosity`. [Codex](https://github.com/openai/codex/blob/main/codex-rs/core/src/client.rs) checks model verbosity support and builds schema controls, but a catalog verbosity flag is not evidence of schema support. Codex schema overrides are therefore disabled. Custom endpoints and Azure have no output overrides.

Pi 1.12's OpenAI and Codex adapters already build reasoning, tool choice, cache keys, output limits and service tier fields with route-specific restrictions. Leave those policies to Pi; don't force public API fields onto subscription traffic. Offline tests check request construction, not account entitlement.

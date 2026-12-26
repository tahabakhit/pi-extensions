# @tahabakhit/pi-gateway

Connect Pi to an AI gateway. The first adapter is [Tailscale Aperture](https://tailscale.com/docs/aperture).
Models, tools and skills can be enabled independently. This is a separate extension, not a fork of the upstream UI.

## Try it without replacing pi-ts-aperture

From the pi-packages checkout, run `npm ci` if dependencies aren't installed.
Create **~/.pi/agent/extensions/gateway.json** (or use the same path relative to your custom Pi agent directory):

```json
{
  "gateway": "aperture",
  "baseUrl": "https://aperture.example.ts.net",
  "skills": {
    "enabled": true,
    "include": ["research", "code-review"],
    "exclude": []
  }
}
```

Replace the hostname. Run `pi -e ./packages/pi-gateway/src/index.js` from the checkout.
Use `/gateway` to see the advertised and selected names. Use `/reload` after edits.
To keep it installed, run `pi install "$PWD/packages/pi-gateway"` from the checkout.
Missing configuration registers only the help command.

- **Skills:** Aperture Chat → Skills → Your skills controls what reaches agents.
  Add library skills there or enable personal skills first. Built-in Chat skills aren't shared.
  See [Aperture's guide](https://tailscale.com/docs/aperture/how-to/use-skills).
  Local `include` defaults to none; use exact names or `["*"]` for all. Exact exclusions win.
  These filters do not hide skills installed elsewhere. Pi controls command-only invocation via
  `disable-model-invocation` in SKILL.md.
- **Trust:** Enable only trusted gateways and skills. A selected skill can contain scripts and
  instructions. Selection trusts future versions too. The extension doesn't run the scripts.
  It reads the MCP catalog via `skills/list` and selected resources via `resources/read` in a
  separate short-lived session, even when tool registration is off. It checks supplied SHA-256
  digests and sizes, and registers only the selected SKILL.md paths. Files are temporary,
  removed on reload or quit, not an offline cache. Discovery errors skip the selection;
  models and tools remain independent. Limits: 15 seconds for discovery, 32 MiB of selected files.
- **Tools:** Enable Pi's built-in MCP and Codemode or tool_search. Use `/mcp` for connection
  status and Pi's `mcp.json` for per-tool exposure. The server name stays `aperture`.
- **Models:** The dedicated provider is also called `aperture`. An omitted or empty providers
  array means all callable providers. Use `/model` to select one. Set
  `shouldSendProvenanceHeaders` to false to opt out of provider attribution headers.

## Replace the old registrations

Disable or remove the old extension **before** enabling the same models or tools here.
Add these top-level fields to gateway.json, adjusting the provider IDs:

```json
{
  "mcp": { "enabled": true },
  "dedicated": {
    "enabled": true,
    "providers": [{ "id": "openrouter", "enabled": true }]
  }
}
```

Restart Pi. This extension does not read or change aperture.json, override upstream
providers, or implement the original onboarding and settings UI. Use a tailnet-accessible
origin with a scheme, without credentials. Prefer HTTPS.

## Development

Run `npm test -w @tahabakhit/pi-gateway`. Adapters register models and tools and return
a discovery callback; Pi lifecycle, selection and filesystem handling are shared.
The Aperture adapter uses the standalone provider from
[Aliou's pi-ts-aperture](https://github.com/aliou/pi-ts-aperture) (MIT) and follows its
native deferred MCP registration pattern.

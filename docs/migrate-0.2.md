# Migrate to Pi UI

`packages/pi-ui` replaces `packages/pi-terminal-ui` in this checkout. The
published `@tahabakhit/pi-terminal-ui` package does not follow a rename.
The new implementation targets Pi 1.10+ and uses the host's own editor.

1. Back up Pi settings and inspect `pi list`. Try `pi -ne -e ./packages/pi-ui`
   from this checkout without changing persistent registrations.
2. Remove the exact previous source from `pi list` (for example,
   `pi remove npm:@tahabakhit/pi-terminal-ui`). Remove stale local path entries
   or copied extensions outside package discovery too. Do not combine with
   Frame, Stamp, Starship, a second footer, or an older timestamp writer.
   If your setup is managed by a profile, update the owning profile instead.
3. From the checkout, run `pi install "$PWD/packages/pi-ui"`. Start a fresh
   session. Check `pi list`, the footer and Ctrl+O on a completed command.

The `statusline-stamp` and `pi-stamp` entry renderers preserve existing
session timestamps. To roll back, remove the new package, restore the saved
settings and the previous source together, and start a fresh session.

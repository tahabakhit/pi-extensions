# Changelog

## 0.3.1

- Show the npm package name without `:src` in Pi’s startup list.

## 0.3.0

Use Pi’s loaded native templates for modes and snippets. Remove separate template directories and automatic learning.

## Earlier development builds

- Bundle Mentor and Explanatory with same-name personal overrides.
- Enable project-local learning records for Mentor and opt-in personal modes.
- Rename pi-snippets to pi-instructions. Replace the previous package registration; existing snippets and saved mode selections still work.
- Add branch-aware /mode instructions from personal Markdown files.

## 0.2.0

- Add an opt-in writing and editing snippet for prose work.
- Set a snippet by filename from the terminal or an RPC client.
- Keep other snippets available when a snippet directory cannot be read.

## 0.1.0 - 2026-11-22

- Add a toggle menu (`/snippets`, Alt+S) for Markdown prompt snippets that prepend or append text to your message.
- Each snippet can apply to the next message only or to every message until turned off.
- Load bundled snippets, then `~/.pi/agent/snippets/`, where a file with the same name overrides a bundled one.
- Leave slash commands and messages injected by other extensions unchanged.

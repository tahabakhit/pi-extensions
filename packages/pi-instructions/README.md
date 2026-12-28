# Pi Instructions

Use native Pi prompts as persistent instructions or combine several on a message.
After publication: `pi install npm:@tahabakhit/pi-instructions`.
For [Git installs](https://github.com/tahabakhit/pi-extensions#install-from-github), select `packages/pi-instructions/**`.

The extension uses the native Markdown prompts Pi already loads. It ships no
templates. Add your own Markdown file to `~/.pi/agent/prompts/` or choose
from the [standalone catalog](https://github.com/tahabakhit/skills/blob/main/docs/prompts.md).
Run `/reload`, then use `/mode` or **Alt+S** to see available prompts.

Replace `<name>` with a prompt's filename without `.md`:

- `/<name>` runs the native prompt once, unchanged.
- `/mode <name>` adds the prompt to system instructions until `/mode off`.
  The status shows ◇ and the active name. Resuming a branch restores its
  mode if the same template path is available.
- `/snippets <name>` adds the prompt to the next ordinary message.
  `/snippets <name> session` repeats it until `/snippets <name> off`.
  Slash commands and extension input skip snippets.
- Press **Alt+S** or run `/snippets`. Enter or Space cycles off → next →
  session. Changes apply immediately. Esc closes the menu. A star marks
  session snippets. Switching branches, sessions or reloading clears snippets.

Both commands also accept `/<name>` as the prompt name. For example,
`/mode /off` selects a template named `off.md`; `/mode off` clears the mode.

Modes and snippets take no arguments. Template defaults apply; other argument
slots expand to empty text. Snippets go before your message unless you set
`placement: append` in the template frontmatter. Run `/reload` after edits.
Review project prompts before selecting them as system instructions.

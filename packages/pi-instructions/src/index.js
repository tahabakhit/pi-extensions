import { getSettingsListTheme } from '@earendil-works/pi-coding-agent';
import { SettingsList, truncateToWidth } from '@earendil-works/pi-tui';
import { installSnippets } from './extension.js';
import { loadPrompts } from './prompts.js';

const ENTRY = 'pi-instructions-mode';

export default function instructions(pi) {
  let catalog;
  const load = () => catalog ??= loadPrompts(pi);
  installSnippets(pi, { SettingsList, truncateToWidth, getSettingsListTheme }, load);

  let mode;
  function show(prompt, ctx) {
    mode = prompt;
    if (ctx.hasUI) ctx.ui.setStatus(ENTRY, mode ? '◇ ' + mode.name : undefined);
  }

  function restore(_event, ctx) {
    catalog = undefined;
    const entry = ctx.sessionManager.getBranch().findLast(e => e.type === 'custom' && e.customType === ENTRY);
    const saved = entry?.data;
    // Never silently promote a different project's same-named prompt.
    const prompt = saved?.name && load().snippets.find(s => s.name === saved.name && s.path === saved.path);
    show(prompt, ctx);
    if (saved?.name && !prompt) ctx.ui.notify('Mode unavailable: ' + saved.name + '. Use /mode to reselect.', 'warning');
  }

  pi.on('session_start', restore);
  pi.on('session_tree', restore);
  pi.on('before_agent_start', event => {
    if (!mode) return;
    const options = event.systemPromptOptions;
    if (options.forceSystemPrompt !== undefined) {
      return { systemPrompt: event.systemPrompt + '\n\n' + mode.body };
    }
    options.sections.instructions_mode = mode.body;
  });

  // A slash distinguishes prompt names from the command's "off" action.
  const choices = () => ['off', ...load().snippets.map(s => '/' + s.name)];
  pi.registerCommand('mode', {
    description: 'Use a native prompt as session instructions or turn it off',
    getArgumentCompletions(prefix) {
      return choices().filter(value => value.startsWith(prefix) || value.startsWith('/' + prefix)).map(value => ({ value, label: value }));
    },
    async handler(args, ctx) {
      let name = args.trim();
      if (!name) {
        const title = 'Mode: ' + (mode ? '/' + mode.name : 'off');
        if (ctx.mode !== 'tui') return ctx.ui.notify(title + ' · ' + choices().join(', '), 'info');
        name = await ctx.ui.select(title, choices());
        if (!name) return;
      }
      const prompt = name === 'off' ? undefined : load().snippets.find(s => s.name === name.replace(/^\//, ''));
      if (!prompt && name !== 'off') return ctx.ui.notify('Unavailable prompt: ' + name, 'warning');
      if (mode !== prompt) pi.appendEntry(ENTRY, prompt ? { name: prompt.name, path: prompt.path } : {});
      show(prompt, ctx);
      ctx.ui.notify('Mode: ' + name, 'info');
    },
  });
}

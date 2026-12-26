import { LEARNING, loadLearning } from './learning.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const bundledDir = join(import.meta.dirname, '../modes');

// Keep the original session key so existing branches still restore.
const ENTRY = 'pi-snippets-mode';
const OFF = 'off';

export function installModes(pi, agentDir) {
  const dir = join(agentDir, 'modes');
  let selected = OFF;
  let current = { name: OFF, body: '' };
  let learning, warning;

  function refreshLearning(ctx) {
    learning = undefined;
    if (!current.tracksLearning) return;
    try {
      learning = loadLearning(ctx);
      warning = undefined;
    } catch (error) {
      if (ctx.hasUI && warning !== error.message) ctx.ui.notify(`Learning records disabled: ${error.message}`, 'warning');
      warning = error.message;
    }
  }

  // Personal files override bundled ones. Never use a session value as a path.
  function files() {
    const modes = new Map();
    for (const root of [bundledDir, dir]) {
      let entries;
      try { entries = readdirSync(root, { withFileTypes: true }); }
      catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      for (const file of entries) {
        if (!file.isFile() || !/^[a-z0-9][a-z0-9_-]*\.md$/.test(file.name)) continue;
        const name = file.name.slice(0, -3);
        if (name !== OFF) modes.set(name, join(root, file.name));
      }
    }
    return modes;
  }

  const choicesForMode = () => [...files().keys()].sort().concat(OFF);

  function activate(name, ctx, restore = false) {
    let body = '';
    let tracksLearning = false;
    if (name !== OFF) {
      try {
        const path = files().get(name);
        if (!path) throw new Error('Unknown mode. Use /mode to list available modes.');
        body = readFileSync(path, 'utf8').trim();
        tracksLearning = body.startsWith(LEARNING);
        if (tracksLearning) body = body.slice(LEARNING.length).trim();
        if (!body) throw new Error('Empty mode file: ' + name);
      } catch (error) {
        if (ctx.hasUI) ctx.ui.notify(error.message, 'warning');
        if (!restore) return;
        name = OFF;
        tracksLearning = false;
      }
    }
    if (!restore && name !== selected) pi.appendEntry(ENTRY, { name });
    if (!restore) selected = name;
    current = { name, body, tracksLearning };
    warning = undefined;
    refreshLearning(ctx);
    if (ctx.hasUI) {
      ctx.ui.setStatus(ENTRY, name === OFF ? undefined : '◇ ' + name);
      if (!restore) ctx.ui.notify('Mode: ' + name, 'info');
    }
  }

  function restore(_event, ctx) {
    const entry = ctx.sessionManager.getBranch().findLast(e => e.type === 'custom' && e.customType === ENTRY);
    selected = entry?.data?.name ?? OFF;
    activate(selected, ctx, true);
  }

  pi.on('session_start', restore);
  pi.on('session_tree', restore);
  // Add one transient snapshot before the request, never to the system prompt or session log.
  pi.on('context_with_system', event => {
    if (!learning?.content) return;
    const messages = event.messages.slice();
    const index = messages.findLastIndex(m => m.role === 'user' || m.role === 'custom');
    if (index < 1) return;
    messages.splice(index, 0, { role: 'custom', customType: 'project-learning', display: false,
      content: learning.content, timestamp: messages[index].timestamp });
    return { messages };
  });
  pi.on('before_agent_start', (event, ctx) => {
    refreshLearning(ctx);
    const instructions = learning ? current.body + '\n\n' + learning.instructions : current.body;
    if (!instructions) return;
    const options = event.systemPromptOptions;
    if (!options?.sections || options.forceSystemPrompt !== undefined) {
      return { systemPrompt: event.systemPrompt + '\n\n' + instructions };
    }
    options.sections.snippets_mode = instructions;
  });

  const label = name => name === current.name ? '✓ ' + name : name;
  pi.registerCommand('mode', {
    description: 'Choose a session instruction mode or turn it off',
    getArgumentCompletions(prefix) {
      try {
        return choicesForMode().filter(value => value.startsWith(prefix)).map(value => ({ value, label: label(value) }));
      } catch { return null; }
    },
    async handler(args, ctx) {
      let name = args.trim();
      if (!name) {
        let choices;
        try { choices = choicesForMode(); }
        catch (error) { return ctx.ui.notify(error.message, 'warning'); }
        const title = 'Mode: ' + current.name;
        if (ctx.mode !== 'tui') return ctx.ui.notify(title + ' · ' + choices.join(', '), 'info');
        if (choices.length === 1 && current.name === OFF) {
          return ctx.ui.notify('Add a Markdown mode in ' + dir + ' first.', 'info');
        }
        const labels = choices.map(label);
        const choice = await ctx.ui.select('Session mode', labels);
        if (!choice) return;
        name = choices[labels.indexOf(choice)];
      }
      activate(name, ctx);
    },
  });
}

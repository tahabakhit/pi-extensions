import { NEXT, OFF, openMenu, STATES, widgetLines } from './menu.js';
import { compose } from './prompts.js';

const WIDGET = 'pi-instructions-snippets';
export const SHORTCUT = 'alt+s';

export function installSnippets(pi, host, load) {
  let snippets = [];
  const states = new Map();

  function refresh(ctx) {
    const result = load();
    snippets = result.snippets;
    for (const id of states.keys()) if (!snippets.some(s => s.id === id)) states.delete(id);
    if (result.problems.length && ctx.hasUI) ctx.ui.notify(`Snippets skipped:\n${result.problems.join('\n')}`, 'warning');
  }

  function showWidget(ctx) {
    if (ctx.mode === 'tui') ctx.ui.setWidget(WIDGET, widgetLines(snippets, states, ctx.ui.theme));
  }

  function setState(id, value, ctx) {
    if (value === OFF) states.delete(id);
    else states.set(id, value);
    showWidget(ctx);
  }

  async function menu(ctx) {
    if (ctx.mode !== 'tui') {
      if (ctx.hasUI) ctx.ui.notify('The snippet menu needs the interactive terminal', 'warning');
      return;
    }
    refresh(ctx);
    if (!snippets.length) {
      ctx.ui.notify('No native prompts available. Add a template and /reload.', 'warning');
      return;
    }
    await openMenu(ctx, host, {
      snippets, states,
      onChange: (id, value) => setState(id, value, ctx),
    });
    showWidget(ctx);
  }

  function reset(_event, ctx) {
    states.clear();
    snippets = [];
    if (ctx.mode === 'tui') ctx.ui.setWidget(WIDGET, undefined);
  }
  pi.on('session_start', reset);
  pi.on('session_tree', reset);

  pi.on('input', (event, ctx) => {
    // Only text a person typed or an RPC client sent. Messages other extensions inject,
    // such as results from delegated agents, pass through untouched.
    if (event.source === 'extension' || states.size === 0) return { action: 'continue' };
    // Slash commands expand after this hook; added text would become their arguments.
    if (event.text.trimStart().startsWith('/')) return { action: 'continue' };
    const active = snippets.filter(s => (states.get(s.id) ?? OFF) !== OFF);
    for (const [id, state] of states) if (state === NEXT) states.delete(id);
    showWidget(ctx);
    if (!active.length) return { action: 'continue' };
    return { action: 'transform', text: compose(event.text, active), images: event.images };
  });

  pi.registerCommand('snippets', {
    description: 'Toggle prompt snippets added to your messages',
    handler: (args, ctx) => {
      if (!args.trim()) return menu(ctx);
      const [name, state = NEXT, extra] = args.trim().split(/\s+/);
      if (extra || !STATES.includes(state)) {
        ctx.ui.notify('Usage: /snippets <prompt> [next|session|off]', 'warning');
        return;
      }
      refresh(ctx);
      const snippet = snippets.find(s => s.id === name.replace(/^\//, ''));
      if (!snippet) {
        ctx.ui.notify(`Unknown snippet: ${name}`, 'warning');
        return;
      }
      setState(snippet.id, state, ctx);
      ctx.ui.notify(`${snippet.name}: ${state}`, 'info');
    },
  });
  pi.registerShortcut(SHORTCUT, {
    description: 'Toggle prompt snippets',
    handler: ctx => menu(ctx),
  });
}

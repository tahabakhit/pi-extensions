import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { Input, matchesKey, truncateToWidth, wrapTextWithAnsi, type KeyId } from '@earendil-works/pi-tui';
import { actions, layouts, levels, name, save, type Settings } from './settings.ts';
import { answers, clean, describe, start, transcript, updates, type Thread } from './thread.ts';

export const oneLine = (text: string) => clean(text).replace(/\s+/g, ' ').trim();
export const key = (data: string, id?: string) => !!id && matchesKey(data, id as KeyId);
export const binding = (value?: string) => value && /^(?:f(?:[1-9]|1[012])|escape|(?:ctrl|alt)\+[a-z0-9])$/.test(value) ? value : undefined;

export function dialogs(ctx: ExtensionCommandContext, flow: AbortController, initial: Settings) {
  let settings = initial;
  const {ui, sessionManager: manager} = ctx;
  const {signal} = flow;

  // Keep all dialogs in overlays. Replacing Pi's editor would restore a stale draft on close.
  async function choose(title: string, options: readonly string[], preview?: string) {
    if (signal.aborted) return;
    return ui.custom<number | undefined>((tui, theme, kb, done) => {
      const close = () => done(undefined);
      signal.addEventListener('abort', close, {once: true});
      const filter = new Input({prompt: 'Filter: '});
      let pasting = false;
      let index = 0, scroll = 0, height = 1, max = 0;
      const items = options.map((label, i) => ({label: oneLine(label), i}));
      const visible = () => items.filter(item => item.label.toLowerCase().includes(filter.getValue().toLowerCase()));
      const page = (by: number) => { scroll = Math.min(max, Math.max(0, scroll + by)); };
      return {
        dispose: () => signal.removeEventListener('abort', close),
        invalidate() {},
        render(width) {
          height = Math.max(1, tui.terminal.rows - 3);
          let lines: string[];
          if (preview !== undefined) {
            const all = wrapTextWithAnsi(preview, Math.max(1, width));
            max = Math.max(0, all.length - height);
            page(0);
            lines = [...all.slice(scroll, scroll + height), 'Enter: confirm · Esc: back · PgUp/PgDn: scroll'];
          } else {
            const list = visible();
            const first = Math.max(0, index - height + 1);
            lines = list.slice(first, first + height).map((item, offset) =>
              first + offset === index ? theme.fg('accent', '> ' + item.label) : '  ' + item.label);
            lines.push(...filter.render(width));
          }
          return [theme.fg('accent', 'BTW · ' + oneLine(title)), ...lines]
            .map(line => truncateToWidth(line, width));
        },
        handleInput(data) {
          if (pasting || data.includes('\x1b[200~')) {
            pasting = !data.includes('\x1b[201~');
            if (preview === undefined) { filter.handleInput(data); index = 0; }
            return;
          }
          if (key(data, 'ctrl+c') || key(data, binding(settings.keybindings?.exit))) return flow.abort();
          if (key(data, 'escape')) return close();
          if (kb.matches(data, 'tui.select.confirm')) return done(preview !== undefined ? 0 : visible()[index]?.i);
          const delta = key(data, 'down') ? 1 : key(data, 'up') ? -1 :
            key(data, 'pageDown') ? height : key(data, 'pageUp') ? -height : 0;
          if (preview !== undefined) page(delta);
          else if (delta) index = Math.max(0, Math.min(index + delta, visible().length - 1));
          else { filter.handleInput(data); index = 0; }
          tui.requestRender();
        },
      };
    }, {overlay: true, overlayOptions: {width: '100%', maxHeight: '100%'}});
  }

  async function configure() {
    const same = 'Same as main thread';
    while (!signal.aborted) {
      const row = await choose('Settings', [
        'Model: ' + (settings.model ?? same), 'Thinking: ' + (settings.thinkingLevel ?? same),
        'Remember fixed level changes: ' + (settings.rememberThinkingLevelChanges ?? true),
        'Layout: ' + (settings.layout ?? 'fullscreen'), 'Pane width: ' + (settings.sidePaneRatio ?? .5),
        'Copy selection automatically: ' + (settings.fullscreenCopyOnSelect ?? true),
        ...actions.map(a => a + ': ' + (settings.keybindings?.[a] ?? (['switchPane','moveResizeWindow','minimizeWindow'].includes(a) ? 'Unbound' : 'default'))),
      ]);
      if (row === undefined) return;
      let change: Settings;
      if (row === 0) {
        const models = ctx.scopedModels.length ? ctx.scopedModels.map(s => s.model) : ctx.modelRegistry.getAvailable();
        const list = models.map(name);
        const i = await choose('Model', [same, ...list]);
        if (i === undefined) continue;
        change = {model: list[i - 1]};
      } else if (row === 1) {
        const i = await choose('Thinking', [same, ...levels]);
        if (i === undefined) continue;
        change = {thinkingLevel: levels[i - 1]};
      } else if (row === 2) change = {rememberThinkingLevelChanges: settings.rememberThinkingLevelChanges === false};
      else if (row === 3) {
        const i = await choose('Layout', layouts);
        if (i === undefined) continue;
        change = {layout: layouts[i]};
      } else if (row === 4) {
        const i = await choose('Pane width', ['20%', '30%', '40%', '50%', '60%', '70%', '80%']);
        if (i === undefined) continue;
        change = {sidePaneRatio: (2 + i) / 10};
      } else if (row === 5) change = {fullscreenCopyOnSelect: settings.fullscreenCopyOnSelect === false};
      else {
        const action = actions[row - 6];
        const keys = Array.from({length: 12}, (_, i) => 'f' + (i + 1));
        const i = await choose(action, ['Reset', ...keys]);
        if (i === undefined) continue;
        const value = keys[i - 1];
        if (value && ((value === 'f5' && settings.layout === 'floating') || actions.some(a => a !== action && settings.keybindings?.[a] === value))) {
          ui.notify('Shortcut already assigned.', 'warning');
          continue;
        }
        change = {keybindings: {[action]: value}};
      }
      if (!signal.aborted) settings = save(ctx, change) ?? settings;
    }
  }

  async function managerMenu(threads: Thread[]) {
    while (!signal.aborted) {
      const i = await choose('Side questions', ['Start from current conversation', 'Start from main thread tree',
        'Resume side thread', 'Settings']);
      if (i === undefined) return;
      const level = settings.thinkingLevel ?? ctx.thinkingLevel ?? 'off';
      if (i === 0) return start(manager, level);
      if (i === 1) {
        const entries = manager.getEntries().reverse();
        const choice = await choose('Choose branch endpoint', entries.map(e =>
          e.id + ' ' + (manager.getLabel(e.id) ?? '') + ' ' + (describe(e) || e.type).slice(0, 160)));
        if (choice !== undefined) return start(manager, level, entries[choice].id);
      }
      if (i === 2) {
        if (!threads.length) { ui.notify('No retained side threads.', 'info'); continue; }
        const choice = await choose('Resume', threads.map(t => {
          const questions = t.history.flatMap(h => 'question' in h ? [h.question] : []);
          return '(' + questions.length + ') ' + (questions[0] ?? 'Main context updates');
        }));
        if (choice !== undefined) return threads[choice];
      }
      if (i === 3) await configure();
    }
  }

  async function review(thread: Thread) {
    const update = updates(manager, thread);
    if (typeof update === 'string') return ui.notify(update, 'warning');
    const title = 'Import ' + thread.session + ' ' + (thread.cursor ?? 'start') + ' → ' + update.cursor +
      ' (' + update.text.length + ' chars)';
    if (await choose(title, [], update.text) !== 0 || signal.aborted) return;
    const check = updates(manager, thread, update.cursor);
    if (typeof check === 'string' || check.text !== update.text || check.cursor !== update.cursor)
      return ui.notify('Main context changed. Review updates again.', 'warning');
    thread.history.push({update: update.text});
    thread.cursor = update.cursor;
    return true;
  }

  async function bring(thread: Thread) {
    const list = answers(thread);
    if (!list.length) { ui.notify('No completed answers.', 'info'); return false; }
    const full = list.map(transcript).join('\n\n');
    const scope = await choose('Bring to main editor', ['Latest (' + transcript(list.at(-1)!).length + ' chars)',
      'From question…', 'Exact text range…', 'Full thread (' + full.length + ' chars)']);
    if (scope === undefined) return false;
    let body = scope === 0 ? transcript(list.at(-1)!) : full;
    if (scope === 1) {
      const from = await choose('From question', list.map(a => a.question));
      if (from === undefined) return false;
      body = list.slice(from).map(transcript).join('\n\n');
    }
    if (scope === 2) {
      const lines = full.split('\n');
      const from = await choose('First line', lines);
      if (from === undefined) return false;
      const end = await choose('Last line', lines.slice(from));
      if (end === undefined) return false;
      body = lines.slice(from, from + end + 1).join('\n');
    }
    const block = 'Context from BTW:\n' + body;
    if (await choose('Load into main editor?', [], block) !== 0) return false;
    const before = ui.getEditorText();
    let result = block, action = 'Loaded';
    if (before) {
      const choice = await choose('Existing draft', ['Append (recommended)', 'Replace…']);
      if (choice === undefined) return false;
      if (choice === 0) { result = before + '\n\n' + block; action = 'Appended'; }
      else {
        if (await choose('Discard the existing draft?', ['Cancel', 'Replace draft']) !== 1) return false;
        action = 'Replaced';
      }
    }
    if (signal.aborted) return false;
    if (before !== ui.getEditorText()) {
      ui.notify('Draft changed. Nothing was overwritten.', 'warning');
      return false;
    }
    ui.setEditorText(result);
    ui.notify(action + ' BTW context (' + block.length + ' chars). Review before sending.', 'info');
    return true;
  }

  return { managerMenu, review, bring, get settings() { return settings; } };
}

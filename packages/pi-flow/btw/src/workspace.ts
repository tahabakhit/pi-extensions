import { clampThinkingLevel, getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { copyToClipboard, getSelectListTheme, type ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { Editor, Input, truncateToWidth, type OverlayHandle } from '@earendil-works/pi-tui';
import { selection, wrapTranscript } from './selection.ts';
import { geometry } from './layout.ts';
import { binding, dialogs, key, oneLine } from './dialogs.ts';
import { name, readSettings, save, type Settings } from './settings.ts';
import { answers, ask, clean, start, transcript, type Thread } from './thread.ts';

type Action = 'import' | 'bring' | 'close';

export async function open(ctx: ExtensionCommandContext, initial: string, threads: Thread[], flow: AbortController, release: () => void) {
  const {ui, modelRegistry, sessionManager} = ctx;
  const {signal} = flow;
  let config: Settings = {};
  try { config = readSettings(); }
  catch { ui.notify('Invalid pi-btw.json. Using defaults; check the file before saving.', 'warning'); }
  const menu = dialogs(ctx, flow, config);
  const selected = initial ? start(sessionManager, config.thinkingLevel ?? ctx.thinkingLevel ?? 'off')
    : await menu.managerMenu(threads);
  if (!selected || signal.aborted) return;
  const thread = selected;
  config = menu.settings;
  const available = modelRegistry.getAvailable();
  const override = config.model && available.find(m => name(m) === config.model);
  if (config.model && !override) ui.notify('BTW model unavailable; trying the main model.', 'warning');
  const model = override || ctx.model;
  if (!model || !available.some(m => name(m) === name(model))) {
    ui.notify('No available BTW model. Check /login and /model.', 'error');
    return;
  }
  const levels = getSupportedThinkingLevels(model);
  thread.level = clampThinkingLevel(model, thread.level);
  function retain() {
    const index = threads.indexOf(thread);
    if (index >= 0) threads.splice(index, 1);
    threads.unshift(thread);
  }

  let draft = '', scroll = 0;
  const queue: string[] = initial ? [clean(initial)] : [];
  let window: ReturnType<typeof geometry> | undefined;

  while (!signal.aborted) {
    let handle: OverlayHandle | undefined;
    const action = await ui.custom<Action>((tui, theme, kb, done) => {
      const layout = window ??= geometry(ctx, config, tui.terminal);
      const previous = 'getFocusedComponent' in tui && typeof tui.getFocusedComponent === 'function'
        ? tui.getFocusedComponent.bind(tui) : undefined;
      const main = previous?.();
      const keys = config.keybindings ?? {};
      const bring = binding(keys.bringToMain) ?? 'ctrl+r';
      const switchKey = binding(keys.switchPane);
      const canSwitch = () => layout.floating || layout.split();
      const reserved = new Set([...Object.values(keys), ...Object.values(kb.getResolvedBindings()).flat()]);
      const update = binding(keys.importMainUpdates) ?? ['f9', 'f10', 'f11'].find(k => !reserved.has(k));
      const cycle = binding(keys.cycleThinkingLevel);
      let current = '', disposed = false, pasting = false;
      let search: Input | undefined;
      let height = 1, max = 0, status = '';
      let match = 0, jump = false;
      let cached: {width: number; size: number; current: string; query?: string; lines: ReturnType<typeof wrapTranscript>; hits: number[]} | undefined;
      const editor = new Editor(tui, {
        borderColor: s => theme.fg(current ? 'accent' : 'border', s), selectList: getSelectListTheme(),
      });
      editor.setText(draft);
      const close = () => done('close');
      const copy = (text: string) => {
        void copyToClipboard(text).then(
          () => { if (!disposed) ui.notify('Copied BTW text.', 'info'); },
          () => { if (!disposed) ui.notify('Could not copy BTW text.', 'warning'); });
      };
      const selected = selection(text => { if (config.fullscreenCopyOnSelect !== false) copy(text); });
      function title(width: number) {
        const label = search && cached?.query
          ? 'BTW · ' + (cached.hits.length ? (match + 1) + '/' + cached.hits.length + ' · ↑↓ matches' : 'No matches')
          : scroll ? 'BTW · Jump to latest' : 'BTW · Side thread';
        const controls = layout.floating && width >= 12 ? (layout.minimized ? '+ □ ×' : '− □ ×') : '';
        return theme.fg('accent', truncateToWidth(label, width - controls.length, '', true) + controls);
      }
      signal.addEventListener('abort', close, {once: true});
      let mainPaste = false;
      const remove = switchKey ? ui.onTerminalInput(data => {
        if (mainPaste || data.includes('\x1b[200~')) {
          mainPaste = !data.includes('\x1b[201~');
          return;
        }
        if (canSwitch() && handle && !handle.isFocused() && previous && previous() === main && key(data, switchKey)) {
          handle.focus();
          return {consume: true};
        }
      }) : undefined;

      async function drain() {
        if (current) return;
        while (queue.length && !disposed && !signal.aborted) {
          current = queue.shift()!;
          tui.requestRender();
          const item = await ask(ctx, model!, thread, current, signal);
          if (disposed || signal.aborted) return;
          current = '';
          if (item) {
            thread.history.push(item);
            retain();
          } else status = 'Request cancelled.';
          tui.requestRender();
        }
      }

      editor.onSubmit = text => {
        const question = clean(text).trim();
        if (!question) return;
        queue.push(question);
        scroll = 0;
        void drain();
      };
      void drain();

      function page(delta: number) {
        scroll = Math.min(max, Math.max(0, scroll + delta));
        tui.requestRender();
      }

      return {
        get focused() { return editor.focused; },
        set focused(v) { editor.focused = v; },
        invalidate() { editor.invalidate(); },
        dispose() {
          disposed = true;
          remove?.();
          signal.removeEventListener('abort', close);
        },
        handleMouse(event) {
          if (event.type === 'wheel') page(-(event.wheelDelta ?? 0));
          if (event.type === 'click' && event.y === 0) {
            const offset = layout.floating && event.width >= 12 ? event.width - event.x : 0;
            if (offset === 1) { layout.finish(); flow.abort(); }
            else if (offset === 3) layout.maximize();
            else if (offset === 5) layout.minimize();
            else page(-Infinity);
          }
          const capture = layout.mouse(event) || selected.mouse(event, layout.split() && !layout.left ? 1 : 0);
          tui.requestRender();
          return {handled: true, focus: event.type === 'click', capture};
        },
        handleInput(data) {
          const input = search ?? editor;
          if (pasting || data.includes('\x1b[200~')) {
            pasting = !data.includes('\x1b[201~');
            input.handleInput(data);
            return;
          }
          status = '';
          if (key(data, 'ctrl+c') || key(data, binding(keys.exit))) return flow.abort();
          if (key(data, switchKey) && canSwitch()) handle?.unfocus();
          else if (layout.input(data)) return tui.requestRender();
          else if (key(data, 'escape')) {
            if (!search) { layout.finish(); return flow.abort(); }
            search = undefined;
            scroll = 0;
          } else if (key(data, 'pageUp')) page(height);
          else if (key(data, 'pageDown')) page(-height);
          else if (search && (key(data, 'up') || key(data, 'down') || key(data, 'enter'))) {
            const n = cached?.hits.length ?? 0;
            if (n) {
              match = (match + (key(data, 'up') ? -1 : 1) + n) % n;
              jump = true;
            }
          } else if (search) { search.handleInput(data); scroll = 0; }
          else if (key(data, 'ctrl+f')) { search = new Input({prompt: 'Search: '}); scroll = 0; }
          else if (key(data, 'ctrl+end')) page(-Infinity);
          else if (key(data, cycle) || (!cycle && kb.matches(data, 'app.thinking.cycle'))) {
            thread.level = levels[(levels.indexOf(thread.level) + 1) % levels.length];
            if (config.thinkingLevel && config.rememberThinkingLevelChanges !== false)
              save(ctx, {thinkingLevel: thread.level});
          } else if (key(data, bring) || key(data, update)) {
            if (current) status = 'Wait for queued answers first.';
            else {
              draft = editor.getExpandedText();
              return done(key(data, bring) ? 'bring' : 'import');
            }
          } else if (kb.matches(data, 'app.message.copy')) {
            const text = selected.text() || answers(thread).at(-1)?.answer;
            if (text) copy(text);
          } else editor.handleInput(data);
          tui.requestRender();
        },
        render(columns) {
          // A side pane can become fullscreen and back without remounting.
          // Don't leave input directed at a now-invisible parent editor.
          if (handle && canSwitch()) release();
          else if (handle && !mainPaste && !handle.isFocused() && previous && previous() === main) handle.focus();
          const rows = Math.max(1, layout.height);
          const width = Math.max(1, layout.split() ? columns - 1 : columns);
          if (layout.minimized) return [title(columns)];
          const input = (search ?? editor).render(Math.max(4, width));
          const tokens = answers(thread).at(-1)?.source.usage?.totalTokens;
          const footer = layout.adjusting ? 'Arrows move · Shift+arrows resize · Esc finish' : status || [current ? 'Working…' : 'BTW', thread.level, oneLine(model.id), tokens && tokens + ' tokens',
            bring + ' bring', update && update + ' import', 'Ctrl+F search', 'Ctrl+C close',
            canSwitch() && switchKey && switchKey + ' focus'].filter(Boolean).join(' · ');
          const pending = queue.slice(0, 2).map(q => 'Steering next: ' + oneLine(q));
          if (queue.length > 2) pending.push('+' + (queue.length - 2) + ' queued');
          const query = search?.getValue();
          const size = thread.history.length;
          const nextHeight = Math.max(1, rows - input.length - pending.length - 2);
          if (!cached || cached.width !== width || cached.size !== size || cached.current !== current || cached.query !== query) {
            const blocks = thread.history.map(transcript);
            if (current) blocks.push('Q: ' + current + '\nWaiting for response…');
            const pattern = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu') : undefined;
            const body = blocks.filter(b => !pattern || pattern.test(b)).join('\n\n');
            const lines = wrapTranscript(body || (query ? 'No matches' : 'Ask a side question.'), width);
            // Match before wrapping, including terms spanning a visual break.
            const hits: number[] = [];
            if (pattern) {
              let row = 0;
              for (const hit of body.matchAll(new RegExp(pattern.source, 'giu'))) {
                while (row + 1 < lines.length && lines[row + 1].offset <= hit.index) row++;
                if (hits.at(-1) !== row) hits.push(row);
              }
            }
            // A queued answer can finish while the user reads older rows.
            // Keep the same top source position through appends and reflow.
            if (!query && cached && !cached.query && scroll > 0) {
              const top = cached.lines[Math.max(0, cached.lines.length - scroll - height)];
              const next = lines.findLastIndex(row => row.offset <= top.offset);
              scroll = Math.max(0, lines.length - next - nextHeight);
            }
            match = cached?.query === query ? Math.min(match, Math.max(0, hits.length - 1)) : 0;
            jump = hits.length > 0;
            cached = {width,size,current,query,lines,hits};
          }
          const {lines} = cached;
          height = nextHeight;
          max = Math.max(0, lines.length - height);
          if (jump) {
            scroll = Math.max(0, lines.length - cached.hits[match] - Math.ceil(height / 2));
            jump = false;
          }
          scroll = Math.min(max, scroll);
          const end = lines.length - scroll;
          const start = Math.max(0, end - height);
          const visible = selected.render(lines.slice(start, end), s => theme.bg('selectedBg', s));
          const active = cached.hits[match];
          if (active >= start && active < end) visible[active - start] = theme.fg('accent', visible[active - start]);
          const blank = Array(height - visible.length).fill('');
          const result = [title(width), ...visible, ...blank, ...pending, ...input, theme.fg('muted', footer)];
          if (result.length > rows) result.pop();
          return result.slice(-rows).map(line => {
            const text = truncateToWidth(line, width, '', true);
            if (!layout.split()) return text;
            const bar = theme.fg('muted', '│');
            return layout.left ? text + bar : bar + text;
          });
        },
      };
    }, {overlay: true, overlayOptions: () => window!.options, onHandle: h => {
      handle = h;
      if (window?.split() || window?.floating) release();
    }});
    if (signal.aborted || !action || action === 'close') break;
    if (action === 'bring' && await menu.bring(thread)) { window?.finish(); break; }
    if (action === 'import' && await menu.review(thread) && !signal.aborted) { retain(); scroll = 0; }
  }
}

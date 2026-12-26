import { join } from 'node:path';

// Toggle states. `next` applies to the next sent message, `session` to every message
// until turned off or the session changes.
export const OFF = 'off';
export const NEXT = 'next';
export const SESSION = 'session';
export const STATES = [OFF, NEXT, SESSION];

const LABEL = { prepend: '↑', append: '↓' };

export function menuItems(snippets, states) {
  return snippets.map(snippet => ({
    id: snippet.id,
    label: `${LABEL[snippet.placement]} ${snippet.name}`,
    description: [snippet.description, `${snippet.placement} · ${join(snippet.source, snippet.id)}`]
      .filter(Boolean).join('\n'),
    currentValue: states.get(snippet.id) ?? OFF,
    values: STATES,
  }));
}

export function widgetLines(snippets, states, theme) {
  const active = snippets.filter(s => (states.get(s.id) ?? OFF) !== OFF);
  if (!active.length) return undefined;
  const mark = s => (states.get(s.id) === SESSION ? `${s.name}*` : s.name);
  const line = (placement, color) => {
    const names = active.filter(s => s.placement === placement).map(mark);
    return names.length ? theme.fg(color, `${LABEL[placement]} ${placement}: ${names.join(' · ')}`) : null;
  };
  return [line('prepend', 'accent'), line('append', 'warning')].filter(Boolean);
}

// Opens Pi's own settings list. Changes apply as they are made; Esc closes.
export function openMenu(ctx, host, { snippets, states, onChange }) {
  return ctx.ui.custom((tui, theme, _keybindings, done) => {
    const list = new host.SettingsList(
      menuItems(snippets, states),
      Math.min(snippets.length + 2, 15),
      host.getSettingsListTheme(),
      (id, value) => onChange(id, value),
      () => done(undefined),
      { enableSearch: snippets.length > 8 },
    );
    const title = theme.fg('accent', theme.bold('Prompt snippets'));
    const hint = theme.fg('dim', 'Enter/Space cycles off → next message → every message (*). Esc closes.');
    return {
      capturesViewportInput: list.capturesViewportInput,
      render: width => [host.truncateToWidth(title, width), host.truncateToWidth(hint, width), '', ...list.render(width)],
      invalidate: () => list.invalidate(),
      handleInput(data) {
        list.handleInput(data);
        tui.requestRender();
      },
    };
  });
}

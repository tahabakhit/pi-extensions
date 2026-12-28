import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import type { OverlayOptions, TuiMouseEvent } from '@earendil-works/pi-tui';
import { binding, key } from './dialogs.ts';
import { save, type Settings } from './settings.ts';

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// Pi resolves the public overlay options on every render, including terminal resizes.
export function geometry(ctx: ExtensionCommandContext, settings: Settings, terminal: {columns: number; rows: number}) {
  const layout = settings.layout ?? 'fullscreen';
  const floating = layout === 'floating';
  const left = layout === 'left-pane';
  const split = () => (left || layout === 'right-pane') && terminal.columns >= 80;
  let saved = settings.sidePaneRatio ?? .5, ratio = saved;
  let width = Math.round(terminal.columns * .8), height = Math.round(terminal.rows * .8);
  let col = settings.floatingWindowPosition?.col ?? Math.floor((terminal.columns - width) / 2);
  let row = settings.floatingWindowPosition?.row ?? Math.floor((terminal.rows - height) / 2);
  let adjusting = false, minimized = false, maximized = false, moved = false;
  let drag: {mode: 'move' | 'resize' | 'split'; x: number; y: number} | undefined;
  const normal = () => floating && !maximized && !minimized;
  const options: OverlayOptions = {
    get width() {
      if (split()) return Math.round(ratio * terminal.columns);
      return normal() ? Math.min(width, terminal.columns) : terminal.columns;
    },
    get maxHeight() {
      if (minimized) return 1;
      return normal() ? Math.min(height, terminal.rows) : terminal.rows;
    },
    get col() { return normal() ? col : undefined; },
    get row() { return minimized ? terminal.rows - 1 : normal() ? row : undefined; },
    anchor: left ? 'left-center' : 'right-center',
  };

  function adjust(resize: boolean, dx: number, dy: number) {
    if (resize) {
      width = clamp(width + dx, 24, terminal.columns);
      height = clamp(height + dy, 6, terminal.rows);
    } else {
      col = clamp(col + dx, 0, Math.max(0, terminal.columns - width));
      row = clamp(row + dy, 0, Math.max(0, terminal.rows - height));
      moved = true;
    }
  }
  function minimize() { minimized = !minimized; adjusting = false; }
  function maximize() { minimized = false; maximized = !maximized; adjusting = false; }
  function input(data: string) {
    if (!floating) return false;
    const keys = settings.keybindings;
    if (key(data, binding(keys?.minimizeWindow))) minimize();
    else if (key(data, 'f5')) maximize();
    else if (normal() && key(data, binding(keys?.moveResizeWindow))) adjusting = !adjusting;
    else if (adjusting) {
      if (key(data, 'escape')) adjusting = false;
      for (const [i, direction] of ['up','right','down','left'].entries()) {
        const resize = key(data, 'shift+' + direction);
        if (resize || key(data, direction)) adjust(resize, [0,1,0,-1][i], [-1,0,1,0][i]);
      }
    } else return minimized;
    if (!normal()) adjusting = false;
    return true;
  }
  function mouse(e: TuiMouseEvent) {
    if (e.type === 'press' && e.button === 'left') {
      const edge = e.x === (left ? e.width - 1 : 0);
      if (split() && edge) drag = {mode:'split', x:e.screenX, y:e.screenY};
      if (normal() && (e.y === 0 || e.y === e.height - 1 || e.x === e.width - 1))
        drag = {mode:e.y === 0 ? 'move' : 'resize', x:e.screenX, y:e.screenY};
      return !!drag;
    }
    if (!drag) return false;
    if (e.type === 'drag') {
      if (drag.mode === 'split') {
        const x = e.screenX / terminal.columns;
        ratio = clamp(left ? x : 1 - x, .2, .8);
      } else adjust(drag.mode === 'resize', e.screenX - drag.x, e.screenY - drag.y);
      drag.x = e.screenX;
      drag.y = e.screenY;
    }
    if (e.type === 'release') {
      if (drag.mode === 'split' && saved !== ratio) {
        if (save(ctx, {sidePaneRatio:ratio})) saved = ratio;
        else ratio = saved;
      }
      drag = undefined;
    }
    return false;
  }
  return {
    options, input, mouse, split, floating, left, minimize, maximize,
    get height() { return Number(options.maxHeight); },
    get minimized() { return minimized; },
    get adjusting() { return adjusting; },
    finish() { if (moved) save(ctx, {floatingWindowPosition:{col, row}}); },
  };
}

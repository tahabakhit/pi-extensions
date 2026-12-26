import { getAgentDir, type ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync, lstatSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import type { Model } from './thread.ts';

export const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export const layouts = ['fullscreen', 'left-pane', 'right-pane', 'floating'] as const;
export const actions = ['exit', 'cycleThinkingLevel', 'bringToMain', 'importMainUpdates', 'switchPane', 'moveResizeWindow', 'minimizeWindow'] as const;
export type Action = typeof actions[number];
export type Settings = {
  model?: string;
  thinkingLevel?: typeof levels[number];
  rememberThinkingLevelChanges?: boolean;
  fullscreenCopyOnSelect?: boolean;
  layout?: typeof layouts[number];
  sidePaneRatio?: number;
  floatingWindowPosition?: {col: number; row: number};
  keybindings?: Partial<Record<Action, string>>;
};
export const name = (m: Model) => m.provider + '/' + m.id;
const file = () => join(getAgentDir(), 'pi-btw.json');
const invalid = () => { throw new Error('Invalid BTW settings'); };
const object = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v);

function check(s: Settings) {
  if (!object(s)) invalid();
  const position = s.floatingWindowPosition;
  if ((position !== undefined && (!object(position) || ![position.col, position.row].every(v => Number.isSafeInteger(v) && v >= 0))) ||
      (s.model !== undefined && (typeof s.model !== 'string' || !/^[^/\s]+\/\S+$/.test(s.model))) ||
      (s.thinkingLevel !== undefined && !levels.includes(s.thinkingLevel)) ||
      (s.fullscreenCopyOnSelect !== undefined && typeof s.fullscreenCopyOnSelect !== 'boolean') ||
      (s.layout !== undefined && !layouts.includes(s.layout)) ||
      (s.sidePaneRatio !== undefined && !(typeof s.sidePaneRatio === 'number' && s.sidePaneRatio >= .2 && s.sidePaneRatio <= .8)) ||
      (s.rememberThinkingLevelChanges !== undefined && typeof s.rememberThinkingLevelChanges !== 'boolean') ||
      (s.keybindings !== undefined && (!object(s.keybindings) || Object.values(s.keybindings).some(v => typeof v !== 'string'))))
    invalid();
  return s;
}

export function readSettings(): Settings {
  const path = file();
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return {};
  if (!info.isFile() || info.size > 65536) invalid();
  return check(JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(readFileSync(path))));
}

// Synchronous small-file transaction: another command cannot interleave read and rename.
export function save(ctx: ExtensionCommandContext, change: Settings) {
  const tmp = file() + '.' + randomUUID();
  try {
    const current = readSettings();
    if (change.keybindings) {
      change.keybindings = {...current.keybindings, ...change.keybindings};
      for (const action of actions) if (change.keybindings[action] === undefined) delete change.keybindings[action];
    }
    const next = check({...current, ...change});
    const content = JSON.stringify(next, null, 2) + '\n';
    if (Buffer.byteLength(content) > 65536) invalid();
    mkdirSync(getAgentDir(), {recursive: true});
    try {
      writeFileSync(tmp, content, {mode: 0o600, flag: 'wx'});
      renameSync(tmp, file());
    } finally {
      rmSync(tmp, {force: true});
    }
    return next;
  } catch {
    ctx.ui.notify('Could not save pi-btw.json. Check settings and permissions.', 'warning');
  }
}

import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir, type Theme, type ThemeColor } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";

export function clean(text: string) {
  return stripTerminalSequences(text).replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim();
}

export const settingsPath = () => join(getAgentDir(), "pi-progress.json");
export interface Settings {
  enabled: boolean;
  displayMode: "adaptive" | "expanded" | "collapsed";
  showCompleted: boolean;
  maxVisibleItems: number | null;
  showProgress: boolean;
  blockedStyle: { icon: string; color: ThemeColor };
}

export const defaults: Settings = {
  enabled: true, displayMode: "adaptive", showCompleted: true, maxVisibleItems: null,
  showProgress: true, blockedStyle: { icon: "⚠", color: "warning" },
};

function record(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}

function parse(raw: unknown, theme?: Theme): Settings {
  if (!record(raw) || ("widget" in raw && !record(raw.widget))) throw Error("Expected a settings object");
  const data = { ...defaults, ...raw.widget as object, ...raw };
  const { enabled, displayMode, showCompleted, maxVisibleItems: limit, showProgress } = data;
  if ([enabled, showCompleted, showProgress].some(value => typeof value !== "boolean") ||
      !["adaptive", "expanded", "collapsed"].includes(displayMode) ||
      (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 50))) {
    throw Error("Invalid display preferences");
  }
  const style = data.blockedStyle;
  const blockedStyle = { ...defaults.blockedStyle };
  if (record(style)) {
    const { icon, color } = style;
    if (typeof icon === "string" && clean(icon) === icon && !/^[\p{M}\p{Cf}\s]/u.test(icon) &&
        visibleWidth(icon) === 1 && [...new Intl.Segmenter().segment(icon)].length === 1) blockedStyle.icon = icon;
    if (theme && typeof color === "string") {
      try {
        theme.getFgAnsi(color as ThemeColor);
        blockedStyle.color = color as ThemeColor;
      } catch { /* Unknown foreground: keep warning. */ }
    }
  }
  return { enabled, displayMode, showCompleted, maxVisibleItems: limit, showProgress, blockedStyle };
}

// Keep read/modify/rename together in one event-loop turn. Never write on load.
export function settings(theme?: Theme, warn?: (message: string) => void, patch?: Partial<Settings>) {
  const path = settingsPath();
  const limit = 64 * 1024;
  let mode = 0o600;
  let raw: unknown = {};
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw Error("Expected a regular file up to 64 KiB");
    mode = stat.mode & 0o777;
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size <= limit) {
      const n = readSync(fd, bytes, size, bytes.length - size, null);
      if (!n) break;
      size += n;
    }
    if (size > limit) throw Error("Settings exceed 64 KiB");
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  const current = parse(raw, theme);
  if (!record(raw)) throw Error("Expected settings object");
  if (!patch) {
    const style = { ...raw.widget as object, ...raw }.blockedStyle;
    if (style !== undefined && (!record(style) ||
        ("icon" in style && style.icon !== current.blockedStyle.icon) ||
        ("color" in style && style.color !== current.blockedStyle.color))) {
      warn?.("Invalid blockedStyle in pi-progress.json; using defaults for invalid fields.");
    }
    return current;
  }
  const updated = { ...raw, ...patch };
  const result = parse(updated, theme);
  const content = JSON.stringify(updated, null, 2) + "\n";
  if (Buffer.byteLength(content) > limit) throw Error("Settings exceed 64 KiB");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + "." + randomUUID();
  try {
    writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
    chmodSync(tmp, mode);
    renameSync(tmp, path);
  } finally {
    try { unlinkSync(tmp); } catch { /* already renamed */ }
  }
  return result;
}

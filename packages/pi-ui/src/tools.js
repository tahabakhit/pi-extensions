import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { plain } from './footer.js';

const names = new Map(Object.entries({
  read: 'Read', edit: 'Edit', write: 'Write', bash: 'Run', grep: 'Grep', find: 'Find', ls: 'List',
}));
const empty = { render: () => [], invalidate() {} };

function subject(name, args) {
  if (name === 'bash') return plain(args.command);
  if (name === 'find' || name === 'grep') return `${plain(args.pattern)}  ${plain(args.path) || '.'}`;
  const path = plain(args.path ?? args.file_path);
  if (name === 'read' && args.offset) return `${path}:${plain(args.offset)}`;
  return path || (name === 'ls' ? '.' : '');
}

function summary(name, result, ctx, theme) {
  if (!result || ctx.isError) return '';
  const { diff, truncation, imageUnsupportedByModel, fullOutputError } = result.details ?? {};
  if (imageUnsupportedByModel) return theme.fg('warning', 'image unsupported');
  if (fullOutputError) return theme.fg('warning', 'log not saved');
  if (truncation?.truncated) return theme.fg('warning', 'truncated');
  if (name === 'edit' && typeof diff === 'string') {
    // Pi's display diff starts changed rows with +/- followed by a line number.
    const added = diff.match(/^\+/gm)?.length ?? 0;
    const removed = diff.match(/^-/gm)?.length ?? 0;
    return theme.fg('toolDiffAdded', `+${added}`) + ' ' + theme.fg('toolDiffRemoved', `−${removed}`);
  }
  if (name === 'read' && result.content[0]?.type === 'text') {
    const text = result.content[0].text.trimEnd();
    const lines = text ? (text.match(/\n/g)?.length ?? 0) + 1 : 0;
    return theme.fg('muted', `${lines} ${lines === 1 ? 'line' : 'lines'}`);
  }
  return Number.isFinite(ctx.durationMs) ? theme.fg('muted', `${(ctx.durationMs / 1000).toFixed(1)}s`) : '';
}

function row(name, args, theme, ctx, result) {
  const mark = ctx.isError ? theme.fg('error', '×') : result ? theme.fg('success', '✓') : theme.fg('warning', '…');
  const title = `${mark} ${theme.fg('mdLink', names.get(name).padEnd(5))} ${subject(name, args ?? {}) || '…'}`;
  const detail = summary(name, result, ctx, theme);
  const error = ctx.isError && result?.content.find(c => c.type === 'text')?.text.trim().split('\n', 1)[0];
  return {
    invalidate() {},
    render(width) {
      if (width < 1) return [];
      const pad = ' '.repeat(Math.min(ctx.outputPad, Math.floor(width / 4)));
      const gap = width - 2 * pad.length - visibleWidth(title) - visibleWidth(detail);
      const lines = [gap >= 2 && detail ? pad + title + ' '.repeat(gap) + detail : truncateToWidth(pad + title, width)];
      if (error) lines.push(truncateToWidth(pad + '  ' + theme.fg('error', plain(error)), width));
      return lines;
    },
  };
}

// Only the final result has both the completed arguments and the output. Give
// it the whole collapsed row. Native renderers retain expansion and full diffs.
export function compactTools(name, next) {
  const native = next();
  if (!names.has(name) || !native?.renderCall || !native.renderResult) return native;
  return {
    renderShell: 'self',
    renderCall(args, theme, ctx) {
      if (ctx.isPartial) return row(name, args, theme, ctx);
      if (!ctx.expanded) return empty;
      return native.renderCall(args, theme, { ...ctx, lastComponent: undefined });
    },
    renderResult(result, options, theme, ctx) {
      if (options.expanded) return native.renderResult(result, options, theme, { ...ctx, lastComponent: undefined });
      if (options.isPartial) return empty;
      return row(name, ctx.args, theme, ctx, result);
    },
  };
}

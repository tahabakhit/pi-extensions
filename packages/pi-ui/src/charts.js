import { visibleWidth } from '@earendil-works/pi-tui';

function renderChart(body, width) {
  const lines = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.some(line => /[\p{Cc}`]/u.test(line))) return;
  if (lines[0] === 'type: bar') lines.shift();
  const title = lines[0]?.match(/^title: +(.+)$/)?.[1];
  if (title) lines.shift();
  if (lines.shift() !== 'data:' || !lines.length || lines.length > 12) return;

  const rows = [];
  for (const line of lines) {
    const split = line.lastIndexOf(' ');
    if (split < 1) return;
    const label = line.slice(0, split).trimEnd();
    const value = line.slice(split + 1);
    const amount = Number(value);
    if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(amount)) return;
    rows.push({ label, size: visibleWidth(label), value, amount });
  }

  const labelWidth = Math.max(...rows.map(row => row.size));
  const valueWidth = Math.max(...rows.map(row => row.value.length));
  // Allow for Pi's two-column code indent and a space on either side of the bar.
  const barWidth = Math.min(32, width - labelWidth - valueWidth - 4);
  if (barWidth < 6 || (title && visibleWidth(title) > width - 2)) return;

  const max = Math.max(...rows.map(row => row.amount));
  const output = ['```text'];
  if (title) output.push(title);
  for (const { label, size, value, amount } of rows) {
    const count = amount ? Math.max(1, Math.round(amount / max * barWidth)) : 0;
    const bar = '█'.repeat(count).padEnd(barWidth);
    output.push(`${label}${' '.repeat(labelWidth - size)} ${bar} ${value.padStart(valueWidth)}`);
  }
  return [...output, '```'].join(body.startsWith('\r\n') ? '\r\n' : '\n');
}

export function chartMarkdown(markdown, { availableWidth, isStreaming }) {
  if (isStreaming || !markdown.includes('```chart')) return markdown;
  if (!Number.isInteger(availableWidth) || availableWidth < 20) return markdown;

  // Track all fences so a chart inside a longer or tilde-fenced example stays literal.
  let open;
  let result = '';
  let cursor = 0;
  for (const match of markdown.matchAll(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)/gm)) {
    const [line, fence, info] = match;
    if (!open) {
      if (fence[0] === '`' && info.includes('`')) continue;
      open = { fence, start: match.index, body: match.index + line.length, chart: line.trimEnd() === '```chart' };
      continue;
    }
    if (!fence.startsWith(open.fence) || info.trim()) continue;
    if (open.chart && match.index - open.body <= 2048) {
      const chart = renderChart(markdown.slice(open.body, match.index), availableWidth);
      if (chart) {
        result += markdown.slice(cursor, open.start) + chart;
        cursor = match.index + line.length;
      }
    }
    open = undefined;
  }
  return result + markdown.slice(cursor);
}

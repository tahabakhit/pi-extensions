import { fetchQuota, usageNames } from './quota.js';
import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

// Paths, tool arguments and extension statuses can contain terminal controls.
export function plain(value) {
  return stripVTControlCharacters(String(value ?? '')).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
}

export function contextSegment(usage) {
  const value = usage?.percent;
  if (!Number.isFinite(value) || value < 0) return { text: '? ctx', color: 'muted' };
  return { text: `${Math.round(value)}% ctx`, color: value >= 90 ? 'error' : value >= 80 ? 'warning' : 'mdLink' };
}

// pi-lean-usage publishes one themed status, e.g. "chatgpt 82% 5h 65% wk · claude 30% wk".
// Match the backend, not the model name: a routed model uses the router's balance.
const usageLabels = new Set(usageNames.values());

function usageRow(status, provider, paint) {
  const name = usageNames.get(provider);
  if (!name) return '';
  const entry = status.split(' · ').find(part => part.startsWith(`${name} `));
  if (!entry) return '';
  const value = entry.slice(name.length + 1);
  const label = paint('accent', name);
  const color = percent => percent <= 10 ? 'error' : percent <= 20 ? 'warning' : 'mdLink';
  const single = value.match(/^(\d+)% (5h|wk|mo)$/);
  if (single) {
    const period = { '5h': '5-hour', wk: 'weekly', mo: 'monthly' }[single[2]];
    return [label, paint('warning', period), paint(color(Number(single[1])), `${single[1]}% left`)];
  }
  if (/^\d+% (?:5h|wk|mo)(?: \d+% (?:5h|wk|mo))+$/.test(value)) {
    return [label, ...value.split(/ (?=\d+%)/).map((part, i) => paint(i === 0 ? 'warning' : color(parseInt(part, 10)), part))];
  }
  return [label, '', paint('mdLink', value)];
}

// Share column widths across both rows, measuring terminal cells rather than ANSI bytes.
function alignedRows(top, bottom, width, measure) {
  if (bottom.length !== 3) return;
  const sizes = top.map((cell, i) => Math.max(measure(cell), measure(bottom[i])));
  if (sizes[0] + sizes[1] + sizes[2] + 4 > width) return;
  return [top, bottom].map(row => row.map((cell, i) => {
    const gap = sizes[i] - measure(cell);
    return ' '.repeat(Math.floor(gap / 2)) + cell + ' '.repeat(Math.ceil(gap / 2));
  }).join('  '));
}

export function renderFooter(ctx, data, theme, width, { truncateToWidth, visibleWidth }, readUsage = () => ctx.getContextUsage(), dirty = false, quota = '') {
  if (width <= 0) return [];
  const paint = (color, text) => theme.fg(color, text);
  const context = contextSegment(readUsage());
  const meter = paint(context.color, context.text);
  const model = paint('accent', plain(ctx.model?.id) || 'no model');
  const effort = plain(ctx.thinkingLevel);
  const thinking = effort && effort !== 'off' ? paint('warning', effort) : '';
  const branch = plain(data.getGitBranch());
  const git = branch && paint('success', branch) + (dirty ? paint('warning', '*') : '');
  const directory = paint('mdLink', plain(basename(ctx.cwd) || ctx.cwd));
  const statuses = [];
  let usage = quota ? usageRow(`${usageNames.get(ctx.model?.provider)} ${plain(quota)}`, ctx.model?.provider, paint) : '';
  for (const [key, raw] of data.getExtensionStatuses()) {
    const text = plain(raw);
    if (key === 'usage' && usageLabels.has(text.split(' ')[0])) usage ||= usageRow(text, ctx.model?.provider, paint);
    else if (text) statuses.push(text);
  }
  const join = parts => parts.filter(Boolean).join('  ');
  const room = width - visibleWidth(meter) - 2;
  if (room <= 0) return [truncateToWidth(meter, width)];
  let right = join([model, thinking]);
  if (visibleWidth(right) > room) right = truncateToWidth(model, room);
  right = join([right, meter]);
  const rows = usage && alignedRows([model, thinking, meter], usage, width, visibleWidth);
  if (rows) right = rows[0];
  const leftWidth = width - visibleWidth(right) - 2;
  const status = statuses.join(' · ');
  const compact = statuses.length ? `+${statuses.length}` : '';
  const left = [join([directory, git, status]), join([git, status]), status, join([git, compact]), compact]
    .find(value => value && visibleWidth(value) <= leftWidth) || '';
  const lines = [left + ' '.repeat(Math.max(0, width - visibleWidth(left) - visibleWidth(right))) + right];
  const lower = rows ? rows[1] : usage && join(usage);
  if (lower && visibleWidth(lower) <= width) lines.push(' '.repeat(width - visibleWidth(lower)) + lower);
  return lines;
}

// A single bounded check per branch change or settled turn, never during paint.
function checkDirty(cwd, done) {
  return execFile('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain'], {
    cwd, timeout: 1500, maxBuffer: 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
  }, (error, stdout) => done(!error && stdout.length > 0));
}

// Host helpers are injected so layout and lifecycle tests need no installed Pi.
export function installFooter(pi, host) {
  let current, requestRender, disposeBranch, refreshGit, cachedUsage;
  let refreshQuota;
  const readUsage = () => {
    const session = current.sessionManager;
    // Pi estimates context by projecting the active branch. A changed leaf
    // invalidates the estimate even if a repaint precedes a lifecycle event.
    const leaf = session?.getLeafId?.();
    const model = current.model;
    if (leaf === undefined) return current.getContextUsage();
    if (cachedUsage?.session === session && cachedUsage.leaf === leaf && cachedUsage.model === model) {
      return cachedUsage.value;
    }
    const value = current.getContextUsage();
    cachedUsage = { session, leaf, model, value };
    return value;
  };
  const dispose = () => {
    disposeBranch?.();
    disposeBranch = requestRender = current = cachedUsage = undefined;
  };
  const refresh = (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    current = ctx;
    cachedUsage = undefined;
    requestRender?.();
  };
  pi.on('session_start', (_event, ctx) => {
    dispose();
    if (ctx.mode !== 'tui') return;
    current = ctx;
    ctx.ui.setFooter((tui, theme, data) => {
      disposeBranch?.();
      requestRender = () => tui.requestRender();
      let disposed = false, pending, dirty = false;
      refreshGit = () => {
        pending?.kill();
        pending = undefined;
        dirty = false;
        requestRender();
        if (!data.getGitBranch() || !ctx.isProjectTrusted?.()) return;
        const job = (host.checkDirty ?? checkDirty)(ctx.cwd, value => {
          if (disposed || job !== pending) return;
          pending = undefined;
          dirty = value;
          requestRender();
        });
        pending = job;
      };
      let controller, backend, quota, lastCheck = -Infinity;
      refreshQuota = () => {
        const provider = current.model?.provider;
        const key = `${provider}:${current.model?.baseUrl}`;
        if (key !== backend) {
          controller?.abort();
          backend = key;
          quota = undefined;
          lastCheck = -Infinity;
        }
        if (!usageNames.has(provider) || Date.now() - lastCheck < 60000) return;
        lastCheck = Date.now();
        controller?.abort();
        controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
        const load = host.fetchQuota ?? fetchQuota;
        load(current, signal, host.readStoredCredential).then(value => {
          if (signal.aborted) return;
          quota = value;
          requestRender();
        }).catch(() => {}); // Optional endpoint: never interrupt a turn on failure.
      };
      refreshQuota();
      const unsubscribe = data.onBranchChange(refreshGit);
      refreshGit();
      const cleanup = () => {
        if (disposed) return;
        disposed = true;
        pending?.kill();
        controller?.abort();
        refreshQuota = refreshGit = undefined;
        unsubscribe();
        if (disposeBranch === cleanup) {
          disposeBranch = requestRender = undefined;
        }
      };
      disposeBranch = cleanup;
      return {
        render: width => !disposed && current ? renderFooter(current, data, theme, width, host, readUsage, dirty, backend === `${current.model?.provider}:${current.model?.baseUrl}` ? quota : undefined) : [],
        invalidate() {},
        dispose: cleanup,
      };
    });
  });
  pi.on('model_select', (event, ctx) => {
    refresh(event, ctx);
    refreshQuota?.();
  });
  for (const event of ['thinking_level_select', 'session_compact',
    'session_tree', 'agent_start', 'message_end']) pi.on(event, refresh);
  pi.on('agent_settled', (event, ctx) => {
    refresh(event, ctx);
    refreshGit?.();
    refreshQuota?.();
  });
  pi.on('session_shutdown', dispose);
}

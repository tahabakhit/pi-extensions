import { isIP } from 'node:net';
import { canSplit, choosePane, fileBlock, openFile, openSplit, supports } from './blocks.js';
import { browser, query, run, shell, validId, viewer } from './cli.js';

async function ports(pi, ctx, info, block) {
  const result = await query(pi, ctx, ['block', 'call', '-s', info.session_id, '-b', block, 'ports']);
  if (!Array.isArray(result?.ports) || result.status === 'unsupported') {
    return ctx.ui.notify('Port discovery unavailable for this terminal.', 'warning');
  }
  const rows = [];
  for (const entry of result.ports) {
    const { port, address, protocol } = entry ?? {};
    if (protocol !== 'tcp' || !Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (typeof address !== 'string' || !isIP(address) || address.includes('%')) continue;
    rows.push((isIP(address) === 6 ? '[' + address + ']' : address) + ':' + port);
  }
  const partial = result.status !== 'ok' || Boolean(result.id);
  ctx.ui.notify('TCP listeners' + (partial ? ' (partial)' : '') + '\n' +
    ([...new Set(rows)].join('\n') || 'None reported'), partial ? 'warning' : 'info');
}

const layouts = new Map([
  ['dev', [['right', 'Server'], ['below', 'Tests']]],
  ['review', [['right', 'Review']]],
  ['logs', [['below', 'Logs']]],
]);

async function explore(pi, ctx, info, unchanged) {
  if (!await supports(pi, ctx, info, [browser, viewer])) return;
  if (!await ctx.ui.confirm('Open Files and Viewer beside Pi?', ctx.cwd)) return;
  if (!await unchanged()) return;
  const layout = { split: {
    direction: 'horizontal', ratio: 0.35,
    before: fileBlock(browser, ctx.cwd),
    after: fileBlock(viewer),
  } };
  return openSplit(pi, ctx, info, layout, ['Files', 'Viewer']);
}

async function layout(pi, ctx, arg, info, unchanged) {
  if (!ctx.isProjectTrusted?.()) return ctx.ui.notify('Workspaces require a trusted project.', 'warning');
  const name = arg || await ctx.ui.select('Workspace layout', [...layouts.keys(), 'explore']);
  if (!name) return;
  if (name === 'explore') return explore(pi, ctx, info, unchanged);
  const plan = layouts.get(name);
  if (!plan) return ctx.ui.notify('Choose dev, review, logs or explore.', 'warning');
  const description = plan.map(([dir, label]) => label + ' (' + dir + ')').join(', ');
  if (!await ctx.ui.confirm('Open shell panes in ' + ctx.cwd + '?', description)) return;
  if (await canSplit(pi, ctx, info)) {
    if (!await unchanged()) return;
    const panes = plan.map(([, label]) => ({ block: { flavor: shell, label, options: { cwd: ctx.cwd } } }));
    const layout = panes.length === 1 ? panes[0] :
      { split: { direction: 'vertical', before: panes[0], after: panes[1] } };
    const direction = plan[0][0] === 'below' ? 'vertical' : 'horizontal';
    return openSplit(pi, ctx, info, layout, plan.map(([, label]) => label), direction);
  }
  // Older Rex versions have only the sequential CLI path. Never switch to it
  // after trying an atomic creation: a timeout may hide a successful mutation.
  let anchor = info.block_id;
  const created = [];
  for (const [direction, label] of plan) {
    if (!await unchanged()) break;
    const result = await query(pi, ctx, ['split', '--json', '-s', info.session_id, '-w', info.window_id,
      '-b', anchor, '--split=' + direction, '--focus=false', '--cwd', ctx.cwd, '--label', label]);
    const block = result?.block_ids?.[0];
    if (!validId(block, 'block') || block === anchor || block === info.block_id) break;
    created.push(label);
    anchor = block;
  }
  if (created.length !== plan.length) {
    return ctx.ui.notify('Layout incomplete. Confirmed: ' + (created.join(', ') || 'none') + '. Inspect Rex before retrying.', 'warning');
  }
  ctx.ui.notify('Opened shell panes: ' + created.join(', '), 'info');
}

export async function workspace(pi, ctx, command, arg, info, unchanged) {
  if (command === 'files' || command === 'view') return openFile(pi, ctx, info, command, arg, unchanged);
  if (command === 'workspace') return layout(pi, ctx, arg, info, unchanged);
  if (command === 'ports' && !arg) return ports(pi, ctx, info, info.block_id);
  if (command === 'ports' && arg !== 'pick') return ctx.ui.notify('Usage: /rex ports [pick]', 'info');
  const pane = command === 'ports' ? await choosePane(pi, ctx, info, 'Inspect TCP listeners', shell) :
    await choosePane(pi, ctx, info, 'Focus Rex pane');
  if (!pane || !await unchanged()) return;
  if (command === 'ports') return ports(pi, ctx, info, pane.block_id);
  const result = await run(pi, ctx, ['--autostart=false', 'block', 'focus', '-s', info.session_id,
    '-w', pane.window_id, pane.block_id]);
  if (result === undefined) ctx.ui.notify('Could not confirm focus. Refresh the pane list.', 'warning');
}

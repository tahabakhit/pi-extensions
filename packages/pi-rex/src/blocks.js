import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { blockTypes, browser, query, shell, validId, viewer } from './cli.js';

export async function canSplit(pi, ctx, info) {
  if (!localServer(info)) return false;
  const method = await query(pi, ctx, ['-S', info.endpoint, 'api', 'describe', 'session.new_split', '--json'], { schema: true });
  const fields = method?.input_schema?.properties;
  return method?.name === 'session.new_split' &&
    ['anchor_id', 'layout', 'focus', 'idempotency_key'].every(key => fields?.[key]);
}

export async function supports(pi, ctx, info, flavors) {
  if (!localServer(info)) {
    ctx.ui.notify('Cannot verify a local Rex server for these paths.', 'warning');
    return false;
  }
  const types = await blockTypes(pi, ctx, info.endpoint);
  if (types.error) {
    ctx.ui.notify('Rex block discovery ' + types.error + '. Check /rex doctor.', 'warning');
    return false;
  }
  for (const flavor of flavors) {
    if (!types.flavors.has(flavor)) {
      ctx.ui.notify('This Rex server does not offer ' + flavor + '.', 'warning');
      return false;
    }
  }
  if (!await canSplit(pi, ctx, info)) {
    ctx.ui.notify('Cannot verify atomic split support on this Rex server.', 'warning');
    return false;
  }
  return true;
}

// One request, even for a nested layout. An interrupted reply is not evidence
// that creation failed; never retry it as a series of individual splits.
export async function openSplit(pi, ctx, info, layout, labels, direction = 'horizontal') {
  const request = {
    session_id: info.session_id, anchor_id: info.block_id, idempotency_key: randomUUID(),
    direction, side: 'after', focus: false, layout,
  };
  const result = await query(pi, ctx, ['-S', info.endpoint, 'api', 'call', '-s', info.session_id,
    'session.new_split', JSON.stringify(request)]);
  const ids = result?.block_ids;
  if (result?.anchor_id !== info.block_id || !Array.isArray(ids) || ids.length !== labels.length ||
      new Set(ids).size !== ids.length || ids.some(id => !validId(id, 'block') || id === info.block_id)) {
    ctx.ui.notify('Layout unconfirmed. Inspect Rex before retrying.', 'warning');
    return;
  }
  ctx.ui.notify('Opened: ' + labels.join(', '), 'info');
  return ids;
}

function localServer(info) {
  return typeof info.endpoint === 'string' && info.endpoint.startsWith('unix://') &&
    [info.host_id, info.instance_id].every(id => typeof id === 'string' && id.length > 0);
}

export function fileBlock(flavor, path) {
  if (flavor === browser) return { block: { flavor, label: 'Files', options: { working_dir: path } } };
  return { block: { flavor, label: 'Viewer', options: path ? { path } : {} } };
}

export async function choosePane(pi, ctx, info, title, flavor) {
  const server = localServer(info) ? ['-S', info.endpoint] : [];
  const result = await query(pi, ctx, [...server, 'block', 'ls', '-s', info.session_id, '--json']);
  if (!Array.isArray(result?.blocks)) {
    ctx.ui.notify('Cannot list Rex panes. Check the connection and try again.', 'warning');
    return;
  }
  const choices = new Map();
  for (const block of result.blocks) {
    if (block?.placement !== 'placed' || block.availability ||
        !validId(block.block_id, 'block') || !validId(block.window_id, 'window')) continue;
    if (flavor && block.flavor !== flavor) continue;
    if (flavor === browser && block.host_id !== info.host_id) continue;
    const type = block.flavor === shell ? 'Terminal' : block.flavor === browser ? 'Files' :
      block.flavor === viewer ? 'Viewer' : 'Block';
    if (type === 'Block' && !(Array.isArray(block.ui) && block.ui.includes('terminal'))) continue;
    const label = String(block.label || type).replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 48);
    const here = block.block_id === info.block_id ? ' (Pi)' : '';
    choices.set((choices.size + 1) + '. ' + label + here + ' · ' + block.block_id.slice(-8), block);
  }
  if (!choices.size) {
    ctx.ui.notify(flavor === browser ? 'No local file browser. Run /rex files first.' : 'No matching panes in this session.', 'warning');
    return;
  }
  return choices.get(await ctx.ui.select(title, [...choices.keys()]));
}

async function selectedPath(pi, ctx, info, pane) {
  const server = ['-S', info.endpoint];
  const details = await query(pi, ctx, [...server, 'api', 'call', '-s', info.session_id,
    'session.describe_block', JSON.stringify({ block_id: pane.block_id })], { schema: true });
  const block = details?.block;
  if (block?.placement !== 'placed' || block.availability ||
      block.block_id !== pane.block_id || block.window_id !== pane.window_id ||
      block.flavor !== browser || block.host_id !== info.host_id || !details.api?.methods?.selected) {
    ctx.ui.notify('Cannot verify this local file browser or its selection support.', 'warning');
    return;
  }
  const result = await query(pi, ctx, [...server, 'block', 'call', '-s', info.session_id,
    '-w', pane.window_id, '-b', pane.block_id, 'selected']);
  if (!result) {
    ctx.ui.notify('Could not read the selection. Check the browser pane.', 'warning');
    return;
  }
  const items = result.items;
  const item = Array.isArray(items) && items.length === 1 && items[0];
  if (!item || typeof item.path !== 'string' || !isAbsolute(item.path) ||
      !['file', 'directory', 'link'].includes(item.kind)) {
    ctx.ui.notify('Select one file or directory in the Rex browser.', 'warning');
    return;
  }
  return item.path;
}

export async function openFile(pi, ctx, info, command, arg, unchanged) {
  if (!ctx.isProjectTrusted?.()) return ctx.ui.notify('Opening files requires a trusted project.', 'warning');
  const files = command === 'files';
  if (!files && !arg) return ctx.ui.notify('Usage: /rex view <path> or /rex view --selected', 'warning');
  const selected = !files && arg === '--selected';
  const flavor = files ? browser : viewer;
  if (!await supports(pi, ctx, info, selected ? [browser, viewer] : [flavor])) return;
  let path = arg || '.';
  if (selected) {
    const pane = await choosePane(pi, ctx, info, 'Choose a local Rex file browser', browser);
    if (!pane) return;
    path = await selectedPath(pi, ctx, info, pane);
    if (!path) return;
  }
  let root, target, entry;
  try {
    root = await realpath(ctx.cwd);
    target = await realpath(isAbsolute(path) ? path : root + sep + path);
    entry = await stat(target);
  } catch {
    return ctx.ui.notify('Cannot resolve that path. Check that it exists and is accessible.', 'warning');
  }
  if (/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(target)) return ctx.ui.notify('Unsafe path characters.', 'warning');
  if (!entry.isDirectory() && (files || !entry.isFile())) {
    return ctx.ui.notify(files ? 'Choose a directory for /rex files.' : 'Choose a regular file or directory.', 'warning');
  }
  const rel = relative(root, target);
  if ((rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) &&
      !await ctx.ui.confirm('Open outside the project in Rex?', target)) return;
  if (!await unchanged()) return;
  const layout = fileBlock(flavor, target);
  return openSplit(pi, ctx, info, layout, [layout.block.label]);
}

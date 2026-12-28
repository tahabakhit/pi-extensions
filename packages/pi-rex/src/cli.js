const schemaLimit = 1024 * 1024;

async function execute(pi, ctx, args, maxBuffer = 65536) {
  try {
    const result = await pi.exec('rex', args, { cwd: ctx.cwd, timeout: 2000, maxBuffer });
    if (result.truncated) return { error: 'truncated' };
    if (result.code === 0 && !result.killed) return { output: result.stdout.trim() };
  } catch {
    // Rex can be missing from PATH even when the shell inherited its environment.
  }
  return { error: 'unavailable' };
}

export async function run(pi, ctx, args) {
  return (await execute(pi, ctx, args)).output;
}

export const shell = 'com.superlogical.terminal.shell';
export const browser = 'com.superlogical.fs.browser';
export const viewer = 'com.superlogical.viewer.file';

// Discovery includes the full schema of every installed block. Keep it out of
// startup and the model context, and never infer missing features on failure.
export async function blockTypes(pi, ctx, endpoint) {
  const server = endpoint ? ['-S', endpoint] : [];
  const args = ['--autostart=false', ...server, 'block', 'types', '--json'];
  const { output, error } = await execute(pi, ctx, args, schemaLimit);
  if (error) return { error };
  let data;
  try {
    data = JSON.parse(output);
  } catch {
    return { error: 'malformed' };
  }
  const flavors = new Set();
  if (!Array.isArray(data?.creators)) return { error: 'malformed' };
  for (const creator of data.creators) {
    if (!Array.isArray(creator?.flavors)) return { error: 'malformed' };
    for (const entry of creator.flavors) {
      if (typeof entry?.flavor !== 'string' || !entry.flavor) return { error: 'malformed' };
      flavors.add(entry.flavor);
    }
  }
  return { flavors };
}

export async function query(pi, ctx, args, { schema = false } = {}) {
  const { output } = await execute(pi, ctx, ['--autostart=false', ...args], schema ? schemaLimit : undefined);
  try {
    return output ? JSON.parse(output) : undefined;
  } catch {
    return undefined;
  }
}

export function validUUID(id) {
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  return typeof id === 'string' && uuid.test(id);
}

export function validId(id, kind) {
  const prefix = kind + ':';
  return typeof id === 'string' && id.startsWith(prefix) && validUUID(id.slice(prefix.length));
}

export function validLocation(info) {
  return info?.block_id === process.env.REX_BLOCK &&
    ['session', 'window', 'block'].every(kind => validId(info?.[kind + '_id'], kind));
}

import { query, validId } from './cli.js';

export function tasks(pi, reviews) {
  const jobs = [];
  let serial = 0;
  let closed = false;
  pi.on('session_shutdown', () => {
    reviews.reset();
    closed = true;
    for (const job of jobs) job.controller.abort();
    jobs.length = 0;
  });

  async function watch(ctx, job) {
    const { signal } = job.controller;
    let state = 'monitor interrupted; check pane';
    try {
      // A nonzero CLI exit can be the child's own exit. Require the JSON payload.
      const result = await pi.exec('rex', ['--autostart=false', 'wait', '--json', job.block],
        { cwd: ctx.cwd, signal, maxBuffer: 65536 });
      if (!result.killed && !result.truncated) {
        const code = JSON.parse(result.stdout).exit_code;
        if (Number.isInteger(code)) state = 'exit ' + code;
      }
    } catch {
      // The server may disconnect or the user may close the pane.
    }
    if (signal.aborted) return;
    job.state = state;
    ctx.ui.notify(job.name + ': ' + state, state === 'exit 0' ? 'info' : 'warning');
  }

  return {
    list(ctx) {
      const rows = jobs.map(job => job.name + ' · ' + job.state + ' · ' + job.block);
      rows.push(...reviews.rows(ctx));
      ctx.ui.notify(rows.join('\n') || 'No tasks launched in this Pi session.', 'info');
    },
    async start(ctx, arg, info, unchanged) {
      if (!ctx.isProjectTrusted?.()) return ctx.ui.notify('Run requires a trusted project.', 'warning');
      const command = arg || (await ctx.ui.input('Shell command to run in a new Rex pane'))?.trim();
      if (!command) return;
      if (/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(command)) return ctx.ui.notify('Use a single-line shell command.', 'warning');
      if (!await ctx.ui.confirm('Run in a new Rex pane?', ctx.cwd + '\n/bin/sh -c: ' + command)) return;
      if (!await unchanged() || closed) return;
      if (jobs.filter(job => job.state === 'running').length >= 8) return ctx.ui.notify('Eight tasks already running.', 'warning');
      const name = 'Pi task ' + ++serial;
      const result = await query(pi, ctx, ['split', '--json', '-s', info.session_id, '-b', info.block_id,
        '--focus=false', '--keep-open', '--cwd', ctx.cwd, '--label', name, '--shell=none', '--', '/bin/sh', '-c', command]);
      if (closed) return;
      const block = result?.block_ids?.[0];
      if (!validId(block, 'block') || block === info.block_id) {
        return ctx.ui.notify('Task launch unconfirmed. Inspect Rex before retrying.', 'warning');
      }
      if (jobs.length >= 20) jobs.splice(jobs.findIndex(job => job.state !== 'running'), 1);
      const job = { block, name, state: 'running', controller: new AbortController() };
      jobs.push(job);
      ctx.ui.notify(name + ' started · ' + block, 'info');
      void watch(ctx, job);
    },
  };
}

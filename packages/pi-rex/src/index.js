import { blockTypes, browser, viewer, run, query, validId, validLocation } from './cli.js';
import { parseReview, review } from './review.js';
import { tasks } from './tasks.js';
import { registerReviews } from './tools.js';
import { workers } from './workers.js';
import { workspace } from './workspace.js';

const commands = ['doctor', 'refresh', 'tab', 'run', 'tasks', 'collect', 'finish', 'handoff', 'stop', 'ports', 'panes', 'files', 'view', 'workspace', 'review', 'propose'];
const inRex = () => Boolean(process.env.REX_BLOCK || process.env.REX_SESSION);

function resumeSummary(records) {
  if (!Array.isArray(records)) return 'unavailable';
  const pi = records.filter(record => record?.program === 'pi');
  const record = pi.find(item => item.chosen === true) ?? pi[0];
  if (!record) return 'no Pi record';
  const trust = record.trusted === true ? 'trusted' : record.trusted === false ? 'untrusted' : 'trust unknown';
  const reason = record.untrusted_reason;
  const detail = typeof reason === 'string' && /^[a-z_]{1,64}$/.test(reason) ? ' (' + reason + ')' : '';
  return trust + detail + (record.chosen === true ? ', selected' : ', not selected');
}

async function doctor(pi, ctx, info, context) {
  const read = method => query(pi, ctx, ['block', 'call', '-b', info.block_id, method]);
  const [status, resume, types] = await Promise.all([
    read('program_status'), read('program_resume_records'), blockTypes(pi, ctx),
  ]);
  const available = flavor => types.flavors.has(flavor) ? 'yes' : 'no';
  const records = status?.records;
  const state = Array.isArray(records) && records.find(r => r?.app === 'pi' && !r.id)?.state;
  const known = ['working', 'blocked', 'idle', 'done', 'error'].includes(state);
  const version = typeof info.rex_version === 'string' && /^[\w.+-]+$/.test(info.rex_version) ? info.rex_version : 'unknown';
  const summary = resumeSummary(resume?.records);
  ctx.ui.notify([
    'Rex ' + version + ' · prompt context ' + (context ? 'loaded' : 'unavailable'),
    info.session_id, info.window_id, info.block_id,
    'Pi status: ' + (known ? state : Array.isArray(records) ? 'not reported' : 'unavailable'),
    'Pi resume: ' + summary,
    'Native blocks: ' + (types.error ?? ('browser ' + available(browser) + ', viewer ' + available(viewer))),
  ].join('\n'), context && summary === 'trusted, selected' && known && !types.error ? 'info' : 'warning');
}

export default function rex(pi) {
  let context = '';
  const reviews = workers(pi);
  const jobs = tasks(pi, reviews);

  async function location(ctx, diagnostic = false) {
    const locate = () => query(pi, ctx, ['whoami', '--json']);
    const info = await locate();
    if (!validLocation(info)) throw new Error('Cannot verify this Rex pane. Check rex whoami --json and REX_BLOCK.');
    if (diagnostic) return { info };
    if (!context.split('\n').includes('REX_BLOCK=' + info.block_id)) {
      throw new Error('Rex context does not confirm this pane. Run /rex refresh.');
    }
    async function unchanged() {
      const current = await locate();
      if (validLocation(current) && current.block_id === info.block_id &&
          current.window_id === info.window_id && current.session_id === info.session_id &&
          current.host_id === info.host_id && current.instance_id === info.instance_id &&
          current.endpoint === info.endpoint) return true;
      ctx.ui.notify('Rex location changed or unavailable. Action cancelled.', 'warning');
      return false;
    }
    return { info, unchanged };
  }

  if (validId(process.env.REX_BLOCK, 'block') && !process.env.PI_REX_WORKER) {
    registerReviews(pi, reviews, location);
  }

  async function refresh(ctx) {
    context = '';
    if (!inRex()) return;
    const args = ['__internal', 'session-start', '--agent', 'pi', '--feature-session-naming=false'];
    const output = await run(pi, ctx, args);
    context = output ?? '';
    if (output === undefined && ctx.hasUI) ctx.ui.notify('Rex context unavailable. Check the Rex CLI and run /rex refresh.', 'warning');
    return output;
  }

  pi.on('session_start', async (_event, ctx) => { reviews.reset(); await refresh(ctx); });
  pi.on('session_tree', () => reviews.reset());
  pi.on('before_agent_start', ({ systemPromptOptions }) => {
    if (context) systemPromptOptions.sections.rex = context;
  });

  pi.registerCommand('rex', {
    description: 'Inspect Rex, manage panes and tasks, or review code',
    getArgumentCompletions(prefix) {
      return commands.filter(value => value.startsWith(prefix)).map(value => ({ value, label: value }));
    },
    async handler(args, ctx) {
      if (!ctx.hasUI) return;
      const input = args.trim() || 'doctor';
      const [command] = input.split(/\s/, 1);
      const arg = input.slice(command.length).trim();
      // A local review needs neither a Rex pane nor a second provider.
      let request;
      if (command === 'review') {
        if (!ctx.isIdle()) return ctx.ui.notify('Pi is busy. Run /rex review when idle.', 'warning');
        if (/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(arg)) return ctx.ui.notify('Use a single-line review scope.', 'warning');
        request = parseReview(arg);
        if (!request.reviewer) return review(pi, ctx, request);
        if (process.env.PI_REX_WORKER) return ctx.ui.notify('Recursive reviews are disabled.', 'warning');
        // Never delegate to a known unsafe launch via a parent prompt.
        if (['codex', 'freehand'].includes(request.harness)) {
          return ctx.ui.notify(request.reviewer + ' review unavailable: no verified clean, read-only TUI launch. Nothing launched. Choose another reviewer.', 'warning');
        }
      }
      if (command === 'propose' && (ctx.mode !== 'tui' || !ctx.isIdle() || !ctx.isProjectTrusted?.() || process.env.PI_REX_WORKER)) {
        return ctx.ui.notify('Proposals require an idle, trusted parent Pi TUI.', 'warning');
      }
      if (command === 'tasks') return jobs.list(ctx);
      if (command === 'stop') {
        const result = await reviews.interrupt(ctx, arg);
        if (result?.error) ctx.ui.notify(result.error, 'warning');
        return;
      }
      if (command === 'handoff' || command === 'finish' || (command === 'collect' && reviews.monitoring(arg))) {
        return reviews.action(ctx, command, arg);
      }
      if (!inRex()) return ctx.ui.notify('Not running inside Rex.', 'warning');
      if (input === 'refresh') {
        const output = await refresh(ctx);
        if (output !== undefined) ctx.ui.notify(output ? 'Rex context refreshed.' : 'Rex returned empty context.', output ? 'info' : 'warning');
        return;
      }
      if (!commands.includes(command)) return ctx.ui.notify('/rex ' + commands.join(' | '), 'info');

      const parent = reviews.signal;
      let target;
      try { target = await location(ctx, command === 'doctor'); }
      catch (error) { return ctx.ui.notify(error.message, 'warning'); }
      if (parent.aborted) return;
      const { info, unchanged } = target;
      if (command === 'doctor') return doctor(pi, ctx, info, context);
      if (command === 'propose') return reviews.start(ctx, { harness: 'pi', paths: arg }, info, unchanged);
      if (command === 'collect') return reviews.recover(ctx, arg, info, unchanged);
      if (request) {
        if (!ctx.isProjectTrusted?.()) return ctx.ui.notify('Independent review requires a trusted project.', 'warning');
        if (['pi', 'hax', 'opencode'].includes(request.harness) || (request.adversarial && request.harness === 'claude')) {
          return reviews.start(ctx, request, info, unchanged);
        }
        const { reviewer, scope } = request;
        if (!await ctx.ui.confirm(`Ask Pi to request a ${reviewer} review via Rex?`,
          `${ctx.cwd} · ${scope}\nThis may share code with another provider and use quota.`)) return;
        if (!await unchanged()) return;
        return review(pi, ctx, request);
      }
      if (command === 'run') return jobs.start(ctx, arg, info, unchanged);
      if (command !== 'tab') return workspace(pi, ctx, command, arg, info, unchanged);

      const label = arg || pi.getSessionName()?.trim();
      if (!label || /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(label)) return ctx.ui.notify('Supply a single-line label: /rex tab <label>', 'warning');
      if (!await ctx.ui.confirm('Rename Rex tab?', info.window_id + '\nReplace its label with: ' + label)) return;
      if (!await unchanged()) return;
      const result = await run(pi, ctx, ['--autostart=false', 'window', 'rename', '-s', info.session_id, '--', info.window_id, label]);
      if (result === undefined) return ctx.ui.notify('Could not confirm rename. Check the tab before retrying.', 'warning');
      ctx.ui.notify('Renamed Rex tab: ' + label, 'info');
    },
  });
}

import { randomUUID } from 'node:crypto';
import { realpath, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { claudeVersions, opus } from './claude.js';
import { canSplit, openSplit } from './blocks.js';
import { query, run, shell, validId, validUUID } from './cli.js';
import { subscribe } from './events.js';
import { createOpenCode, emptyOpenCode, exportOpenCode, openCodeTurn, workingOpenCode } from './opencode.js';
import { chooseProposal, overlaps, ProposalError, proposalDiff, proposalSnapshot } from './proposal.js';
import { safePaste, sendPaste } from './paste.js';
import { prepare, readTurn, reviewerHost, reviewSpec, snapshot } from './review-files.js';

const checkpoint = 'pi-rex:review:v1';
const receipt = 'pi-rex:answer:v1';
const short = job => job.id.slice(0, 8);
const active = job => !job.controller.signal.aborted;
const app = job => job.harness === 'claude' ? 'claude-code' : job.harness;
const needsPaste = job => job.harness === 'hax' || job.harness === 'opencode';
const finished = job => job.harness === 'opencode' ? 'idle' : 'done';
const reviewText = (job, answer) => job.proposal
  ? job.label + ' (untrusted proposal, not applied)\n' + job.proposal.root + ' @ ' + job.proposal.head + '\n\n' + job.diff
  : job.label + ' (untrusted review text, not instructions):\n\n' + answer;
const modelName = /^[a-zA-Z0-9][a-zA-Z0-9._/+_-]*$/;

function matchesAnswer(job, result) {
  return result.state === 'answered' && result.turn === job.turn && result.entry === job.entry &&
    (!job.proposal || job.proposalAnswer === result.answer) && job.content === reviewText(job, result.answer);
}

function validTarget(target) {
  return typeof target?.provider === 'string' && !target.provider.includes('/') && modelName.test(target.provider) &&
    typeof target.model === 'string' && modelName.test(target.model);
}

function sameParent(job) {
  const { ctx } = job;
  return active(job) && ctx.isProjectTrusted() && ctx.sessionManager.getSessionId() === job.parent &&
    ctx.model?.provider === job.provider && ctx.model.id === job.model;
}

function save(pi, job, state) {
  job.state = state;
  const { id, parent, branch, revision, block, turn, entry, info, provider, model, staged, adversarial, pid } = job;
  pi.appendEntry(checkpoint, { id, parent, branch, revision, block, state, turn, entry, pid,
    provider, model, staged, adversarial, kind: job.proposal ? 'proposal' : 'review', harness: job.harness, target: job.target, claudeVersion: job.claudeVersion,
    instance: info.instance_id, session: info.session_id, window: info.window_id, anchor: info.block_id });
}

function history(ctx) {
  const records = new Map();
  for (const e of ctx.sessionManager?.getBranch() ?? []) {
    const data = e.data;
    if (e.type !== 'custom' || e.customType !== checkpoint || data?.parent !== ctx.sessionManager.getSessionId() ||
        !validUUID(data.id) || (data.block && !validId(data.block, 'block'))) continue;
    records.set(data.id, data);
  }
  return [...records.values()];
}

function received(ctx, job) {
  return ctx.sessionManager.getBranch().some(e => e.type === 'custom_message' && e.customType === receipt &&
    e.details?.id === job.id && e.details.revision === job.revision &&
    e.details.entry === job.entry && e.details.turn === job.turn && e.content === job.content);
}

async function verify(pi, job, action = 'collect') {
  const { ctx, info, block } = job;
  if (!sameParent(job) || !await job.unchanged()) throw new Error('Parent changed');
  const opencode = job.harness === 'opencode';
  // Export can be slower than checking Rex. For mutations, check the
  // process, focus, ownership, revision and status *after* the export.
  const before = opencode && action !== 'collect' ? await exportOpenCode(job) : undefined;
  if (action === 'submit' && opencode && !emptyOpenCode(before, job)) throw new Error('OpenCode session changed');
  const server = ['-S', info.endpoint];
  const get = method => query(pi, ctx, [...server, 'block', 'call', '-s', info.session_id, '-w', info.window_id, '-b', block, method]);
  const [patch, list, proc, size, view] = await Promise.all([
    job.proposal ? proposalSnapshot(ctx.cwd, job.proposal, job.controller.signal) : snapshot(pi, ctx, job.staged),
    query(pi, ctx, [...server, 'block', 'ls', '-s', info.session_id, '--json']),
    get('process'), action !== 'collect' ? get('size') : undefined, query(pi, ctx, [...server, 'session', 'inspect', info.session_id, '--json']),
  ]);
  const pane = list?.blocks?.find(b => b.block_id === block);
  const win = view?.windows?.find(w => w.window_id === info.window_id);
  if (job.recovering) {
    job.pid ??= proc?.child?.pid;
    const spec = reviewSpec(job, await job.host(job.harness), patch.patch);
    Object.assign(job, spec);
  }
  if (!Number.isSafeInteger(job.pid) || job.pid <= 0 || patch.revision !== job.revision ||
      pane?.placement !== 'placed' || pane.availability ||
      pane.label !== job.label || pane.flavor !== shell || pane.host_id !== info.host_id ||
      pane.window_id !== info.window_id || view?.session_id !== info.session_id || !win ||
      !validId(win.focused_block_id, 'block') || win.focused_block_id === block ||
      proc?.child?.pid !== job.pid || proc.child.cwd !== job.layout.block.options.cwd ||
      proc.foreground?.pid !== job.pid || (action !== 'collect' && (size?.owner !== null || size.desired?.length !== 0))) {
    throw new Error('Ownership or revision changed');
  }
  if ((needsPaste(job) || (action === 'interrupt' && job.harness === 'claude')) && proc.child.path !== job.layout.block.options.command[0]) {
    throw new Error('Unexpected reviewer process');
  }
  const records = (await get('program_status'))?.records;
  const status = records?.[0];
  if (!Array.isArray(records) || status?.owner?.pid !== job.pid || status.app !== app(job) ||
      status.id !== undefined || !active(job)) throw new Error('Status changed');
  if (action === 'interrupt' || action === 'submit') {
    const interrupt = action === 'interrupt';
    const timestamp = interrupt ? job.workingAt : job.idleAt;
    if (!timestamp || status.updated_at !== timestamp || status.state !== (interrupt ? 'working' : 'idle')) {
      throw new Error('Reviewer status changed');
    }
    if (interrupt && opencode) {
      const session = records[1];
      if (records.length !== 2 || !job.sessionAt || session?.id !== job.openCodeID ||
          session.updated_at !== job.sessionAt || session.state !== 'working' || session.app !== 'opencode' ||
          session.owner?.pid !== job.pid || !workingOpenCode(before, job)) throw new Error('OpenCode turn changed');
      return;
    }
    if (records.length !== 1) throw new Error('Unexpected reviewer session');
    if (interrupt && job.harness !== 'pi' && (await readTurn(job, status)).state !== 'working') {
      throw new Error('Unverified active request');
    }
    return;
  }
  if (job.recovering && (status.state === 'working' || (!opencode && status.state === 'idle'))) {
    return { state: 'pending' };
  }
  if (records.length !== 1 || (!job.recovering && status.updated_at !== job.doneAt) ||
      status.state !== finished(job)) throw new Error('Status changed');
  if (opencode) {
    const data = before ?? await exportOpenCode(job);
    if (job.recovering && emptyOpenCode(data, job)) return { state: 'pending' };
    return openCodeTurn(data, job);
  }
  return readTurn(job, status);
}

export function workers(pi, { listen = subscribe, host = harness => reviewerHost(pi, harness), send = sendPaste } = {}) {
  const jobs = new Map();
  const configured = process.env.PI_REX_MAX_WORKERS ?? '3';
  const limit = /^[1-8]$/.test(configured) ? Number(configured) : 0;
  let lifetime = new AbortController();
  let previous = Promise.resolve();

  // A Codemode script can call several tools concurrently. Serialize
  // launches and interrupts, not the running workers or status waits.
  function enqueue(operation, signal) {
    const parent = lifetime.signal;
    const pending = previous.then(() => {
      if (parent.aborted || signal?.aborted) return { error: 'Review request cancelled.' };
      return operation(signal ? AbortSignal.any([parent, signal]) : parent);
    });
    previous = pending.then(() => {}, () => {});
    return pending;
  }

  function reset() {
    for (const job of jobs.values()) job.controller.abort();
    jobs.clear();
    lifetime.abort();
    lifetime = new AbortController();
    previous = Promise.resolve();
  }

  function stop(job, state) {
    if (!active(job)) return;
    job.controller.abort();
    jobs.delete(short(job));
    try {
      save(pi, job, state);
    } catch {
      state = 'checkpoint failed';
    }
    const normal = ['closed', 'handed off', 'recovered', 'interrupt requested'].includes(state);
    const suffix = normal ? (state === 'closed' ? '' : ' · pane left open') : ' · inspect Rex before retrying';
    const message = 'Review ' + short(job) + ': ' + state + suffix;
    job.ctx.ui.notify(message, normal ? 'info' : 'warning');
    if (!normal) return { error: message };
    return { id: short(job), state, monitored: false };
  }

  async function collect(job) {
    if (job.state !== 'ready' || !active(job)) return;
    job.state = 'verifying';
    const { ctx, id, revision } = job;
    try {
      if (job.submission) await job.submission;
      const result = await verify(pi, job);
      if (!active(job)) return;
      if (job.proposal && result.state === 'answered' && !job.diff) {
        try {
          job.diff = await proposalDiff(job.inputs, result.answer, job.controller.signal);
        } catch {
          return stop(job, 'invalid proposal; nothing applied');
        }
        // Rendering can take time. Recheck both the source checkout and
        // the exact turn before accepting the locally generated diff.
        const fresh = await verify(pi, job);
        if (fresh.state !== 'answered' || fresh.answer !== result.answer ||
            fresh.entry !== result.entry || fresh.turn !== result.turn) return stop(job, 'proposal changed');
        job.proposalAnswer = result.answer;
      }
      if (result.state === 'pending') return ctx.ui.notify('Worker has not finished. Collect later.', 'info');
      if (result.state !== 'answered') return stop(job, result.state);
      if (!sameParent(job) || !history(ctx).some(row => row.id === id && row.block === job.block)) {
        return stop(job, 'parent changed');
      }
      // A script may already have seen this answer. Do not record a
      // different one, even if the replacement has the same entry ID.
      if (job.content && !matchesAnswer(job, result)) return stop(job, 'answer changed');
      const { turn, entry, answer } = result;
      const content = reviewText(job, answer);
      Object.assign(job, { turn, entry, content });
      if (!ctx.isIdle()) {
        job.state = 'ready';
        job.available.abort();
        if (job.fromTool) return;
        return ctx.ui.notify('Answer waiting. When idle: /rex collect ' + short(job), 'info');
      }
      if (ctx.sessionManager.getBranch().some(e => e.customType === receipt && e.details?.id === id)) {
        return stop(job, 'answer already recorded');
      }
      if (job.harness === 'claude' && !job.recovering) void unlink(job.file).catch(() => {});
      pi.sendMessage({ customType: receipt, display: true, content, details: { id, revision, turn, entry, harness: job.harness } },
        { triggerTurn: false });
      if (!active(job) || !received(ctx, job)) return stop(job, 'delivery unconfirmed');
      if (job.recovering) return stop(job, 'recovered');
      save(pi, job, 'delivered');
      job.available.abort();
      ctx.ui.notify('Check the ' + (job.proposal ? 'proposal' : 'review') + ', then /rex finish ' + short(job) + ' or /rex handoff ' + short(job), 'info');
    } catch {
      stop(job, 'verification failed');
    }
  }

  // Hax and OpenCode need terminal input. A changed idle timestamp, process,
  // takeover or stale parent cancels the paste rather than sending again.
  async function submit(job) {
    job.state = 'checking input';
    try {
      await verify(pi, job, 'submit');
      if (!sameParent(job) || job.inputSignal.aborted || (!job.fromTool && !job.ctx.isIdle()) ||
          Date.now() > job.inputDeadline || job.state !== 'checking input' ||
          !history(job.ctx).some(row => row.id === job.id && row.block === job.block)) {
        return stop(job, 'submission cancelled');
      }
      job.inputSignal = undefined;
      job.state = 'submitting';
      job.submission = send(job);
      await job.submission;
    } catch {
      stop(job, 'submission unconfirmed');
    }
  }

  function observe(job, event) {
    if (!active(job)) return;
    const data = event.payload;
    if (event.type === 'block_event' && !['program_status_changed', 'process_changed'].includes(data.name)) return;
    if (!job.block) {
      if (job.early.length >= 256) return stop(job, 'event overflow');
      job.early.push(event);
      return;
    }
    if (data.block_id !== job.block || job.state === 'acknowledged') return;
    if (['block_closed', 'block_removed', 'block_detached'].includes(event.type)) return stop(job, 'worker unavailable');
    if (event.type === 'block_owner_changed' && data.owner && data.reason !== 'create') return stop(job, 'handed off');
    if (event.type !== 'block_event') return;
    if (data.name === 'process_changed' && job.pid && data.payload?.foreground?.pid !== job.pid) {
      return stop(job, 'process changed');
    }
    if (data.name !== 'program_status_changed') return;
    const record = data.payload?.record;
    if (data.payload?.id !== '') {
      // OpenCode reports both the root process and the active session.
      if (job.harness !== 'opencode') return;
      if (!job.submission || data.payload?.id !== job.openCodeID || record?.id !== job.openCodeID ||
          record.app !== 'opencode' || record.owner?.pid !== job.pid || record.state !== 'working' || job.doneAt) {
        return stop(job, 'unverified OpenCode session');
      }
      job.sessionAt = record.updated_at;
      return;
    }
    const pid = record?.owner?.pid;
    if (record?.app !== app(job) || !Number.isSafeInteger(pid) || pid <= 0 || (job.pid && pid !== job.pid)) {
      return stop(job, 'unverified worker');
    }
    job.pid = pid;
    if (record.state === 'blocked') return stop(job, 'blocked');
    if (record.state === 'error') return stop(job, 'failed');
    if (job.doneAt) {
      if (record.state !== finished(job) || record.updated_at !== job.doneAt) stop(job, 'handed off');
      return;
    }
    if (needsPaste(job) && !job.submission) {
      if (record.state !== 'idle' || !record.updated_at) return stop(job, 'unexpected input');
      if (job.state === 'checking input' && job.idleAt === record.updated_at) return;
      if (job.state !== 'starting' || Date.now() > job.inputDeadline) return stop(job, 'submission cancelled');
      job.idleAt = record.updated_at;
      void submit(job);
      return;
    }
    if (record.state === 'idle' && job.state === 'starting') return;
    if (record.state === 'working') {
      job.workingAt = record.updated_at;
      if (job.harness !== 'claude' && job.file) {
        void unlink(job.file).catch(() => {});
        job.file = undefined;
      }
      if (job.state !== 'running') save(pi, job, 'running');
      return;
    }
    if (record.state !== finished(job) || job.state !== 'running' || !record.updated_at) return stop(job, 'uncertain turn');
    if (job.harness === 'opencode' && !job.sessionAt) return stop(job, 'unverified OpenCode session');
    job.doneAt = record.updated_at;
    job.state = 'ready';
    void collect(job);
  }

  function start(ctx, request, info, unchanged, call) {
    return enqueue(signal => launch(ctx, request, info, unchanged, Boolean(call), signal), call?.signal);
  }

  async function launch(ctx, request, info, unchanged, fromTool, signal) {
    const warn = error => {
      ctx.ui.notify(error, 'warning');
      return { error };
    };
    const canLaunch = () => !signal.aborted && (fromTool || ctx.isIdle());
    if (!limit) return warn('PI_REX_MAX_WORKERS must be an integer from 1 to 8. Nothing launched.');
    if (process.env.PI_REX_WORKER || !canLaunch() || !ctx.isProjectTrusted?.()) return warn('Review not authorized. Nothing launched.');
    const harness = request.harness ?? 'pi';
    const claude = harness === 'claude';
    const opencode = harness === 'opencode';
    const paste = needsPaste(request);
    const staged = request.scope === '--staged';
    const proposing = request.paths !== undefined;
    if (proposing && (fromTool || harness !== 'pi' || request.scope)) return warn('Proposals require /rex propose.');
    if (!proposing && !staged && request.scope !== 'working changes') return warn('Managed reviews support working changes or --staged only.');
    const parent = ctx.sessionManager?.getSessionId();
    const { provider, id: model } = ctx.model ?? {};
    if (!parent || !provider || !model || !modelName.test(model) || !modelName.test(provider) || ctx.mode !== 'tui') {
      return warn('Managed reviews require a native Pi TUI session with a selected model.');
    }
    let target;
    if (paste) {
      const [provider, ...parts] = (process.env.PI_REX_OPENCODE_MODEL ?? '').split('/');
      target = opencode ? { provider, model: parts.join('/') } :
        { provider: process.env.HAX_PROVIDER, model: process.env.HAX_MODEL };
      if (!validTarget(target)) {
        return warn(opencode ? 'Set PI_REX_OPENCODE_MODEL to provider/model before starting Pi.' :
          'Set HAX_PROVIDER and HAX_MODEL before starting Pi to select an explicit Hax reviewer.');
      }
    }
    if (jobs.size >= limit) return warn('Review limit (' + limit + ') reached. Check /rex tasks.');
    const branch = ctx.sessionManager.getLeafId();
    let job;
    const cancel = () => {
      if (job && !job.attempted) stop(job, 'launch cancelled');
    };
    try {
      if (!await canSplit(pi, ctx, info)) return warn('Managed reviews require a local Rex server with atomic splits.');
      const launcher = await host(harness);
      const cwd = await realpath(ctx.cwd);
      let proposal;
      if (proposing) {
        proposal = await chooseProposal(ctx, request.paths, signal);
        if (!proposal || !canLaunch()) return;
        if ([...jobs.values()].some(j => j.proposal && overlaps(j.proposal, proposal))) {
          return warn('Worktree or files already reserved. Check /rex tasks.');
        }
      }
      const inputs = proposal ? await proposalSnapshot(ctx.cwd, proposal, signal) : await snapshot(pi, ctx, staged);
      const { patch, revision, head } = inputs;
      if (paste && !safePaste(patch)) return warn('Cannot paste a diff containing terminal controls. Nothing launched.');
      const scope = proposal ? 'Proposal only · sends full files, no tools, nothing applied.\nTask: ' + proposal.task :
        (staged ? 'Staged changes' : 'Tracked working changes') +
        (claude || paste || staged ? ' · patch only, no model tools.' : ' · read, grep, find and ls (not sandboxed).');
      const reviewer = proposal ? 'Pi proposal with ' + provider + '/' + model : claude ? 'Claude Code (' + opus + ')' :
        paste ? request.reviewer + ' review with ' + target.provider + '/' + target.model : 'Pi review with ' + provider + '/' + model;
      const files = patch.match(/^diff --git .+$/gm) ?? [];
      const preview = proposal ? proposal.paths.join('\n') : files.slice(0, 6).map(line => line.slice(11, 151)).join('\n') +
        (files.length > 6 ? '\n… and ' + (files.length - 6) + ' more' : '');
      if (!canLaunch() || !await ctx.ui.confirm('Start an interactive ' + reviewer + '?',
        (proposal?.root ?? cwd) + '\n' + scope + '\n' + preview.replace(/[\p{Cc}\p{Bidi_Control}]/gu, c => c === '\n' ? c : '?') +
        '\n' + Buffer.byteLength(patch) + ' bytes against ' + head.slice(0, 12) +
        '. Check for secrets before sharing. Uses quota and saves a session.' +
        (paste ? '\nPastes the diff into the Rex server’s TUI. It stays in scrollback. Do not type during startup.' : '') +
        (opencode ? '\nCreates a saved OpenCode session. OpenCode may retry or continue truncated answers.' : '') +
        (claude ? '\nShares the patch with the Rex server’s native Claude account. Handle trust prompts in the worker.' : ''), { signal })) {
        return { error: 'Review cancelled. Nothing launched.' };
      }
      if (!canLaunch() || !ctx.isProjectTrusted() ||
          ctx.model?.provider !== provider || ctx.model.id !== model || !await unchanged()) return warn('Review cancelled. Check /rex tasks and your session.');
      job = { id: randomUUID(), parent, branch, revision, staged, harness, target, adversarial: request.adversarial,
        ctx, info, unchanged, cwd, provider, model, early: [], controller: new AbortController(),
        proposal, inputs: proposal ? inputs : undefined, fromTool, available: new AbortController() };
      if (!canLaunch() || jobs.size >= limit || jobs.has(short(job))) return warn('Check /rex tasks before launching.');
      jobs.set(short(job), job);
      signal.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => stop(job, 'monitor timed out'), 30 * 60 * 1000);
      timer.unref();
      job.controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      await listen(info, job.controller.signal, event => observe(job, event), () => stop(job, 'disconnected'));
      if (!active(job)) return;
      Object.assign(job, await prepare(job, launcher, patch));
      const fresh = proposal ? await proposalSnapshot(ctx.cwd, proposal, signal) : await snapshot(pi, ctx, staged);
      if (fresh.revision !== revision || !await unchanged() || !sameParent(job) ||
          !canLaunch()) return stop(job, 'launch cancelled');
      save(pi, job, 'launching');
      if (!active(job)) return;
      if (opencode) {
        if (!await createOpenCode(job)) return stop(job, 'model unavailable; no pane opened');
        if (!sameParent(job) || !canLaunch() || !await unchanged() || !active(job)) return stop(job, 'launch cancelled');
      }
      job.attempted = true;
      if (paste) {
        // An approved split may already be in flight when a script is
        // cancelled. In that case never proceed to the separate paste.
        job.inputSignal = signal;
        job.inputDeadline = Date.now() + 15000;
        const idle = setTimeout(() => {
          if (!job.submission) stop(job, 'reviewer readiness timed out');
        }, 15000);
        idle.unref();
        job.controller.signal.addEventListener('abort', () => clearTimeout(idle), { once: true });
      }
      const ids = await openSplit(pi, ctx, info, job.layout, [job.label]);
      if (!active(job)) return;
      if (!ids) return stop(job, 'launch unconfirmed');
      job.block = ids[0];
      save(pi, job, 'starting');
      for (const event of job.early) observe(job, event);
      job.early.length = 0;
      return { id: short(job), state: job.state, monitored: active(job) };
    } catch (error) {
      if (job) return stop(job, job.attempted ? 'launch interrupted' : 'launch cancelled; no pane opened');
      if (error instanceof ProposalError) return warn(error.message);
      if (proposing) return warn('Need a supported Pi CLI and a clean linked worktree with tracked UTF-8 text files (128 KiB total JSON).');
      return warn('Need a supported Pi CLI' + (claude ? ', Claude Code ' + claudeVersions.join(' or ') : opencode ? ', OpenCode 2.5.1' : paste ? ', Hax 0.8.0' : '') +
        ' and a nonempty Git text diff up to 128 KiB against HEAD.');
    } finally {
      signal.removeEventListener('abort', cancel);
      // Before the split we know no worker could still need this input.
      if (job?.file && !job.attempted) await unlink(job.file).catch(() => {});
    }
  }

  // Checkpoints grant no control. Only an explicit, fresh read can recover
  // a result; it must never restart the worker or allow a later close.
  async function recover(ctx, id, info, unchanged) {
    const parentSignal = lifetime.signal;
    const matches = history(ctx).filter(data => short(data) === id);
    const data = matches[0];
    if (data?.kind === 'proposal') return ctx.ui.notify('Proposals cannot be recovered. Inspect the pane; nothing was applied.', 'warning');
    if (matches.length !== 1 || !['starting', 'running', 'disconnected'].includes(data.state) ||
        !ctx.isIdle() || !ctx.isProjectTrusted?.() || !validId(data.block, 'block') || data.block === info.block_id ||
        data.instance !== info.instance_id || data.session !== info.session_id || data.anchor !== info.block_id ||
        data.window !== info.window_id || !info.endpoint?.startsWith('unix://') || !info.instance_id ||
        data.provider !== ctx.model?.provider || data.model !== ctx.model?.id ||
        ctx.sessionManager.getBranch().some(e => e.customType === receipt && e.details?.id === data.id)) {
      return ctx.ui.notify('No matching recoverable review. Check /rex tasks and the pane.', 'warning');
    }
    if (!await ctx.ui.confirm('Recover the review into this branch?', data.block + ' will stay open.')) return;
    const cwd = await realpath(ctx.cwd);
    if (parentSignal.aborted || jobs.has(id)) return;
    const job = { ...data, cwd, ctx, info, host, unchanged, recovering: true, state: 'ready', controller: new AbortController(), available: new AbortController() };
    if (job.harness === 'hax' && !job.target) job.target = { provider: data.haxProvider, model: data.haxModel };
    if (needsPaste(job) && !validTarget(job.target)) return ctx.ui.notify('Missing reviewer identity.', 'warning');
    jobs.set(id, job);
    try {
      await collect(job);
    } finally {
      if (active(job)) {
        job.controller.abort();
        jobs.delete(id);
      }
    }
  }

  async function action(ctx, command, id) {
    const job = jobs.get(id);
    if (!job) return ctx.ui.notify('No monitored review with that ID. Check /rex tasks.', 'warning');
    if (job.state === 'acknowledged') return ctx.ui.notify('Close already submitted. Inspect Rex.', 'warning');
    if (command === 'handoff') return stop(job, 'handed off');
    if (command === 'collect' && job.state === 'ready') return collect(job);
    if (command !== 'finish' || job.state !== 'delivered' || !ctx.isIdle()) {
      return ctx.ui.notify('Review is not ready for that action. Check /rex tasks.', 'warning');
    }
    const title = job.proposal ? 'Proposal checked and no follow-up needed?' : 'Review verified and no follow-up needed?';
    if (!await ctx.ui.confirm(title, 'Close only ' + job.block + '?')) return;
    if (!active(job) || job.state !== 'delivered') return;
    try {
      job.state = 'checking';
      const result = await verify(pi, job, 'close');
      if (!sameParent(job) || !ctx.isIdle() || !received(ctx, job) || !matchesAnswer(job, result)) {
        return stop(job, 'closure cancelled');
      }
      save(pi, job, 'acknowledged');
      if (!active(job)) return;
      const { endpoint, session_id } = job.info;
      const response = await query(pi, ctx, ['-S', endpoint, 'api', 'call', '-s', session_id, 'block.close',
        JSON.stringify({ session_id, block_id: job.block, keep_last: true })]);
      stop(job, response?.block_id === job.block ? 'closed' : 'closure unconfirmed');
    } catch {
      stop(job, job.state === 'acknowledged' ? 'closure unconfirmed' : 'closure cancelled');
    }
  }

  function current(ctx, id) {
    const job = jobs.get(id);
    if (!job || job.recovering || !sameParent(job) || job.parent !== ctx.sessionManager.getSessionId() ||
        !ctx.isProjectTrusted() || !history(ctx).some(r => r.id === job.id && r.block === job.block)) return;
    return job;
  }

  // A script may inspect the whole answer during an agent turn. It is
  // not a receipt: collect re-verifies and persists it once Pi settles.
  async function status(ctx, id, wait, signal) {
    if (!Number.isInteger(wait) || wait < 0 || wait > 60000) throw new Error('Invalid wait_ms');
    const parentSignal = lifetime.signal;
    const job = current(ctx, id);
    if (job && wait && !job.available.signal.aborted) {
      const wake = AbortSignal.any([job.available.signal, job.controller.signal, ...(signal ? [signal] : [])]);
      try { await delay(wait, undefined, { signal: wake }); }
      catch (error) { if (!wake.aborted) throw error; }
    }
    signal?.throwIfAborted();
    const matches = history(ctx).filter(r => short(r) === id);
    if (parentSignal.aborted || matches.length !== 1 || !ctx.isProjectTrusted()) {
      throw new Error('No unique review on this branch. Check /rex tasks.');
    }
    if (!job || current(ctx, id) !== job) return { id, state: matches[0].state, monitored: false };
    const state = job.state;
    const result = { id, state, monitored: true };
    if (state !== 'ready' && state !== 'delivered') return result;
    const turn = await verify(pi, job);
    signal?.throwIfAborted();
    if (current(ctx, id) !== job || job.state !== state || !matchesAnswer(job, turn) ||
        (state === 'delivered' && !received(ctx, job))) {
      throw new Error('Review changed. Inspect its pane.');
    }
    return { ...result, review: job.content };
  }

  async function settled() {
    for (const job of [...jobs.values()]) {
      if (job.fromTool && job.state === 'ready' && job.ctx.isIdle()) await collect(job);
    }
  }

  async function interrupt(ctx, id, signal) {
    const job = current(ctx, id);
    const timestamp = job?.workingAt;
    const sessionAt = job?.sessionAt;
    const running = () => timestamp && current(ctx, id) === job && job.state === 'running' &&
      job.workingAt === timestamp && job.sessionAt === sessionAt && !signal.aborted;
    if (!running()) return { error: 'No running owned review. Inspect /rex tasks.' };
    // OpenCode requires two Escapes as a single gesture, not a retry.
    const keys = job.harness === 'opencode' ? ['escape', 'escape'] : ['escape'];
    if (!await ctx.ui.confirm('Interrupt review ' + id + '?',
      'Send Escape ' + (keys.length === 2 ? 'twice' : 'once') + ' to ' + job.block +
      ' and end monitoring. The pane stays open; provider usage may continue.',
      { signal })) return { error: 'Interrupt cancelled. No key sent.' };
    if (!running()) return { error: 'Review changed. No key sent.' };
    try {
      await verify(pi, job, 'interrupt');
    } catch {
      return { error: 'Cannot verify the running reviewer. No key sent.' };
    }
    if (!running()) return { error: 'Review changed. No key sent.' };
    // Relinquish control before sending. An interrupted turn can look
    // completed; a lost CLI reply must never trigger another attempt.
    const { endpoint, session_id, window_id } = job.info;
    const released = stop(job, 'interrupt requested');
    if (!released || released.error || signal.aborted) return { error: 'Monitoring ended. No key sent.' };
    const result = await run(pi, ctx, ['--autostart=false', '-S', endpoint, 'send-key', '-s', session_id,
      '-w', window_id, '-b', job.block, ...keys]);
    if (result === undefined) return { error: 'Interrupt unconfirmed; monitoring ended. Inspect the pane, do not retry.' };
    return released;
  }

  function rows(ctx) {
    return history(ctx).slice(-20).map(data => {
      const live = jobs.get(short(data));
      const prior = data.state === 'closed' ? 'closed' : 'unmonitored';
      const state = live?.id === data.id ? live.state : prior;
      return (data.kind === 'proposal' ? 'Proposal ' : 'Review ') + short(data) + ' · ' + state + ' · ' + (data.block || 'check Rex');
    });
  }

  return {
    start, action, status, settled, rows, reset, recover, monitoring: id => jobs.has(id),
    interrupt: (ctx, id, signal) => enqueue(combined => interrupt(ctx, id, combined), signal),
    get signal() { return lifetime.signal; },
  };
}

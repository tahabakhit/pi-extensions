import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { clean } from './progress/settings.ts';
import registerProgress from './progress/index.ts';
import { Type } from 'typebox';
import {
  contract, defaults, entryType, parseObjective, plausible, restore, running, settings, type Goal,
} from './state.ts';

const controls = ['goal_complete', 'goal_wait', 'goal_blocked'];
const options = ['--from-plan', 'status', 'pause', 'resume', 'clear', 'edit ', '--tokens ', 'edit --tokens '];
const textField = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const goal_id = textField(128);
const strict = { additionalProperties: false };
const common = { exposure: 'model-only', executionMode: 'sequential' } as const;
const ownedPrompt = 'pi-goal:request';
const mutations = new Set(['write', 'edit', 'replace', 'insert', 'delete', 'move', 'copy']);
const checks = new Set(['bash', 'powershell', 'read', 'grep', 'find', 'ls', 'remote_bash']);

function status(g?: Goal) {
  if (!g) return 'No goal. Use /goal <objective>.';
  return [
    'Goal ' + g.status + ': ' + g.objective,
    g.turns + ' automatic responses; ' + g.tokens + (g.budget ? '/' + g.budget : '') + ' tokens',
    g.reason, g.deadline && new Date(g.deadline).toISOString(), g.evidence,
  ].filter(Boolean).join('\n');
}

export default function goal(pi: ExtensionAPI) {
  const checklist = registerProgress(pi);
  let current: Goal | undefined;
  let session: ExtensionContext['sessionManager'] | undefined;
  let limits = defaults;
  let timer: NodeJS.Timeout | undefined;
  let direct = false;
  let mixed = false;
  // Count actual work turns, not prose, nested tool counts or failed control calls.
  let attempted = false;
  let workStreak = 0;
  let progress = false;
  let revision = 0;
  const started = new Map<string, number>();

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }

  function paint(ctx: ExtensionContext) {
    if (ctx.mode !== 'tui') return;
    const g = current;
    const deadline = g?.deadline ? ' · wake ' + new Date(g.deadline).toLocaleTimeString() : '';
    const reason = g?.reason ? ' · ' + clean(g.reason).slice(0, 80) : '';
    ctx.ui.setStatus('goal', g && 'Goal ' + g.status + ' · ' + g.turns + '/' + limits.turns +
      ' turns · ' + g.tokens + ' tokens' + deadline + reason);
    // Keep the next action visible even when a custom footer collapses statuses.
    ctx.ui.setWidget('flow-goal', g && g.status !== 'complete' ? [
      'Goal · ' + g.status + ' · ' + clean(g.objective).slice(0, 100),
      ...(g.reason ? [clean(g.reason).slice(0, 140) + deadline + ' · /goal resume'] : []),
    ] : undefined);
  }

  function save(ctx: ExtensionContext, next?: Goal) {
    pi.appendEntry(entryType, next ? { ...next } : null);
    if (next?.id !== current?.id || next?.status !== 'active') {
      attempted = false;
      workStreak = 0;
    }
    current = next;
    cancel();
    paint(ctx);
    if (next?.status === 'waiting') arm(ctx, next);
  }

  function pause(ctx: ExtensionContext, reason: string) {
    if (!current || !running(current)) return;
    save(ctx, { ...current, status: 'paused', reason, deadline: undefined });
    if (ctx.hasUI) ctx.ui.notify('Goal paused: ' + reason + '. Use /goal resume.', 'warning');
  }

  // A synchronous query lets other continuation owners yield without sharing package code.
  pi.events.on('workflow:mutex:v1', (p: any) => {
    if (session && p?.session === session && p.group === 'agent-workflow' && running(current)) p.busy = true;
  });
  pi.events.on('pi-goal:query', (p: any) => {
    if (session && p?.session === session && typeof p.reply === 'function') {
      p.reply({ ownsContinuation: running(current), goal: current && { ...current } });
    }
  });
  function toolsAvailable() {
    const active = pi.getActiveTools();
    return controls.every(name => active.includes(name));
  }

  function occupied() {
    if (running(current)) return false;
    const attempt = { session, group: 'agent-workflow', busy: false };
    pi.events.emit('workflow:mutex:v1', attempt);
    return attempt.busy;
  }

  function launch(ctx: ExtensionContext, next: Goal, human: boolean) {
    direct = human;
    progress = mixed = false;
    started.clear();
    save(ctx, next);
    // A custom request cannot expand skills, slash commands or prompt templates.
    try {
      pi.sendMessage({
        customType: ownedPrompt, details: { id: next.id }, display: true,
        content: (human ? 'Pursue this goal: ' : 'Deadline reached. Recheck external state for: ') + next.objective,
      }, { triggerTurn: true });
      // sendMessage is void; guard an asynchronous rejection before the first response.
      if (current === next) {
        timer = setTimeout(() => {
          if (current === next && ctx.isIdle()) pause(ctx, 'Request did not start');
        }, 2000).unref();
      }
    } catch {
      pause(ctx, 'Request failed to start');
    }
  }

  function arm(ctx: ExtensionContext, waiting: Goal) {
    if (waiting.deadline === undefined) return;
    const delay = Math.min(2147483647, Math.max(0, waiting.deadline - Date.now()));
    timer = setTimeout(() => {
      if (current !== waiting || session !== ctx.sessionManager) return;
      if (!ctx.isIdle() || ctx.hasPendingMessages()) {
        timer = setTimeout(() => arm(ctx, waiting), 1000).unref();
        return;
      }
      if (Date.now() < waiting.deadline!) return arm(ctx, waiting);
      launch(ctx, { ...waiting, status: 'active', deadline: undefined, reason: undefined, observation: undefined }, false);
    }, delay).unref();
  }

  function bind(ctx: ExtensionContext, reload: boolean) {
    cancel();
    session = ctx.sessionManager;
    mixed = direct = progress = false;
    started.clear();
    current = undefined;
    attempted = false;
    workStreak = 0;
    const restored = restore(session.getBranch());
    if (restored && running(restored) &&
        !(reload && restored.status === 'waiting' && !occupied() && toolsAvailable())) {
      // Checkpoint this disarm. A later /reload must not rearm a historical deadline.
      save(ctx, { ...restored, status: 'paused', deadline: undefined, reason: 'Restored branch; use /goal resume' });
      return;
    }
    current = restored;
    if (current?.status === 'waiting') arm(ctx, current);
    paint(ctx);
  }
  pi.on('session_start', (event, ctx) => {
    try { limits = settings(join(getAgentDir(), 'pi-goal.json')); }
    catch {
      limits = defaults;
      ctx.ui.notify('Invalid pi-goal.json; using finite defaults.', 'warning');
    }
    bind(ctx, event.reason === 'reload');
  });
  pi.on('session_tree', (_, ctx) => bind(ctx, false));
  pi.on('session_shutdown', () => {
    cancel();
    session = current = undefined;
    started.clear();
  });

  pi.registerCommand('goal', {
    description: 'Start an objective or use --from-plan, status, edit, pause, resume or clear',
    getArgumentCompletions(prefix) {
      const items = options.filter(x => x.startsWith(prefix.trimStart())).map(value => ({ value, label: value.trim() }));
      return items.length ? items : null;
    },
    async handler(args, ctx) {
      let input = args.trim();
      const show = (content: string) => {
        if (ctx.hasUI) ctx.ui.notify(content, 'info');
        else pi.sendMessage({ customType: 'pi-goal:status', content, display: true });
      };
      let objective: string | undefined;
      if (!input && ctx.mode === 'tui') {
        const before = current;
        const owner = session;
        const leaf = ctx.sessionManager.getLeafId();
        const unchanged = () => owner === session && before === current && leaf === ctx.sessionManager.getLeafId();
        const choices = ['Status', 'Limits'];
        if (!before || before.status === 'complete') choices.push('Start');
        if (running(before)) choices.push('Pause');
        if (before && before.status !== 'complete') {
          if (before.status !== 'active') choices.push('Resume');
          choices.push('Edit');
        }
        if (before) choices.push('Clear');
        const choice = await ctx.ui.select('Goal · ' + (before?.status ?? 'none'), choices);
        if (!choice || !choices.includes(choice)) return;
        if (!unchanged()) return show('Goal changed. Open /goal again.');
        if (choice === 'Limits') {
          const wait = limits.wait === null ? 'off' : limits.wait + ' ms';
          return show('Automatic responses: ' + limits.turns + '\nNo-progress turns: ' + limits.idle +
            '\nDefault wait: ' + wait + '\nToken budget: ' + (before?.budget ?? 'none'));
        }
        input = choice.toLowerCase();
        if (choice === 'Clear' && !await ctx.ui.confirm('Clear this goal?', 'Stop any active work and forget the objective on this branch.')) return;
        if (choice === 'Start' || choice === 'Edit') {
          const launchNow = choice === 'Start' || running(before);
          objective = (await ctx.ui.editor(launchNow ? 'Objective · submit to run' : 'Objective · submit to save',
            choice === 'Edit' ? before?.objective : ''))?.trim();
          if (!objective) return;
        }
        if (!unchanged()) return show('Goal changed. Open /goal again.');
      }
      if (!input || input === 'status') return show(status(current));
      if (input === 'pause' || input === 'clear' || input === 'stop') {
        const abort = running(current) && !ctx.isIdle();
        if (input === 'pause') {
          if (!running(current)) return show(status(current));
          pause(ctx, 'Paused by user');
        } else {
          save(ctx);
          show('Goal cleared.');
        }
        if (abort) ctx.abort();
        return;
      }
      if (!ctx.isIdle() || ctx.hasPendingMessages()) return show('Pi is busy.');
      if (/^(pause|resume|status|clear|stop)\s/.test(input)) return show('Unexpected /goal arguments.');
      const resume = input === 'resume';
      const edit = /^edit(?:\s|$)/.test(input);
      if (resume || edit) {
        if (!current || current.status === 'complete' || (resume && current.status === 'active')) {
          return show(status(current));
        }
      } else if (current && current.status !== 'complete') {
        return show('Use /goal edit or /goal clear before replacing this goal.');
      }
      if (input === '--from-plan') {
        const branch = ctx.sessionManager.getBranch();
        const entry = branch.findLast(e => e.type === 'custom' && e.customType === 'tahabakhit:plan:v1');
        const saved = entry?.type === 'custom' ? entry.data as { phase?: string; plan?: string } : undefined;
        if (saved?.phase !== 'saved' || typeof saved.plan !== 'string' || !saved.plan.trim())
          return show('Save the reviewed proposal with /plan save first.');
        if (!ctx.hasUI) return show('Approving a saved plan requires a TUI or RPC confirmation.');
        objective = 'Implement and verify this plan:\n\n' + saved.plan;
        if (objective.length > 4000) return show('Plan too long for Goal. Use /plan edit to shorten it.');
        if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(objective))
          return show('Remove control characters with /plan edit before approval.');
        const leaf = ctx.sessionManager.getLeafId();
        if (!await ctx.ui.confirm('Start Goal with automatic turns and workspace changes?', objective)) return;
        if (session !== ctx.sessionManager || leaf !== session.getLeafId() || !ctx.isIdle() || ctx.hasPendingMessages())
          return show('Session or plan changed. Review again before starting.');
      }
      const parsed = resume ? current : parseObjective(objective ?? (edit ? input.slice(4) : input));
      if (!parsed) return show('Use /goal [edit] [--tokens 100k] <objective> (1–4000 characters).');
      const previous = resume || edit ? current : undefined;
      const tokens = previous?.tokens ?? 0;
      const budget = parsed.budget ?? previous?.budget;
      if (budget !== undefined && budget <= tokens) return show('Raise the budget with /goal edit --tokens.');
      const next: Goal = {
        id: randomUUID(), status: 'active', objective: parsed.objective, tokens, budget,
        turns: resume && previous?.status === 'waiting' ? previous.turns : 0,
        idleTurns: 0, attempts: 0,
      };
      if (edit && !running(previous)) {
        save(ctx, { ...next, status: 'paused', reason: 'Edited; use /goal resume' });
        return show(status(current));
      }
      if (occupied()) return show('Another workflow is active.');
      if (!toolsAvailable()) return show('Enable all three Goal tools first.');
      launch(ctx, next, true);
      if (!ctx.hasUI) await ctx.waitForIdle();
    },
  });

  function finish(ctx: ExtensionContext, id: string, signal: AbortSignal | undefined, patch: Partial<Goal>) {
    signal?.throwIfAborted();
    if (ctx.sessionManager !== session || current?.status !== 'active' || current.id !== id || mixed) {
      throw Error('No matching active Goal contract. Do not retry stale calls.');
    }
    if (patch.status === 'complete' && (!current.observation || !plausible(patch.evidence!))) {
      throw Error('Run successful checks after edits and summarize the observed results before completing.');
    }
    if (patch.status === 'blocked' && workStreak < 3) {
      throw Error('Need consecutive tool-backed attempts. Finish independent work and check authorized alternatives first.');
    }
    const next = { ...current, ...patch };
    save(ctx, next);
    return { terminate: true, content: [{ type: 'text' as const, text: status(next) }], details: { goal: { ...next } } };
  }

  pi.registerTool({
    ...common, name: 'goal_complete', label: 'Complete goal',
    description: 'Only under the current active Goal contract, alone after verifying every requirement',
    parameters: Type.Object({ goal_id, summary: Type.String({
      description: 'Outcome, checks run and observed evidence', minLength: 1, maxLength: 4000,
    }) }, strict),
    async execute(_, p, signal, _update, ctx) {
      return finish(ctx, p.goal_id, signal, { status: 'complete', evidence: p.summary.trim() });
    },
  });
  pi.registerTool({
    ...common, name: 'goal_blocked', label: 'Block goal',
    description: 'Only under the current active Goal contract, alone after the same external blocker recurs on three consecutive attempts',
    parameters: Type.Object({
      goal_id, reason: textField(1000), evidence: textField(4000), repeated_turns: Type.Integer({ minimum: 3 }),
    }, strict),
    async execute(_, p, signal, _update, ctx) {
      if (!p.reason.trim() || !p.evidence.trim() || !Number.isSafeInteger(p.repeated_turns) || p.repeated_turns < 3) {
        throw Error('Supply the external action and evidence from at least three consecutive attempts.');
      }
      return finish(ctx, p.goal_id, signal, {
        status: 'blocked', reason: p.reason.trim(), evidence: p.evidence.trim(), repeatedTurns: Math.min(p.repeated_turns, workStreak),
      });
    },
  });
  pi.registerTool({
    ...common, name: 'goal_wait', label: 'Wait for external wake',
    description: 'Only under the current active Goal contract, alone for an arranged external wake or one safety deadline',
    parameters: Type.Object({
      goal_id, reason: textField(1000),
      resume_after_ms: Type.Optional(Type.Integer({ minimum: 1, maximum: 2147483647 })),
    }, strict),
    async execute(_, p, signal, _update, ctx) {
      if (!p.reason.trim()) throw Error('Name the external wake event.');
      const delay = p.resume_after_ms ?? limits.wait;
      return finish(ctx, p.goal_id, signal, {
        status: 'waiting', reason: p.reason.trim(),
        deadline: delay === null ? undefined : Date.now() + Math.max(10000, delay),
      });
    },
  });

  function wake(ctx: ExtensionContext) {
    if (current?.status !== 'waiting') return;
    direct = false;
    save(ctx, { ...current, status: 'active', reason: undefined, deadline: undefined, observation: undefined });
  }
  pi.on('before_agent_start', (_, ctx) => {
    if (running(current) && !toolsAvailable()) return pause(ctx, 'Goal tools disabled');
    wake(ctx);
  });
  pi.on('message_start', ({ message }, ctx) => {
    if (message.role === 'user' || (message.role === 'custom' && message.customType !== 'pi-goal:status' && !ctx.isIdle())) wake(ctx);
  });
  // Per-request context, not a persisted system section: no stale contract after a terminal tool.
  pi.on('context', ({ messages }) => {
    // Upstream stored its contract in history. Never project that old authority.
    const history = messages.filter(m => m.role !== 'custom' ||
      !['goal-contract', 'pi-goal:contract', 'pi-goal:status'].includes(m.customType));
    if (current?.status !== 'active') return history.length === messages.length ? undefined : { messages: history };
    return { messages: [...history, {
      role: 'custom', customType: 'pi-goal:contract', content: contract(current), display: false, timestamp: Date.now(),
    }] };
  });

  pi.on('message_end', ({ message }, ctx) => {
    if (current?.status !== 'active' || message.role !== 'assistant' || message.stopReason === 'aborted') return;
    const calls = message.content.filter(b => b.type === 'toolCall');
    mixed = calls.length > 1 && calls.some(b => controls.includes(b.name));
    const u = message.usage;
    const usage = u?.totalTokens || (u?.input + u?.output + u?.cacheRead + u?.cacheWrite);
    if (current.budget && !(usage > 0)) {
      pause(ctx, 'Token accounting unavailable');
      ctx.abort();
      return;
    }
    save(ctx, {
      ...current, turns: current.turns + (direct ? 0 : 1), attempts: current.attempts + 1,
      tokens: current.tokens + (Number.isSafeInteger(usage) && usage > 0 ? usage : 0),
    });
    direct = false;
  });
  pi.on('tool_call', (_, ctx) => {
    if (session !== ctx.sessionManager) return;
    if (current?.status === 'waiting') return { block: true, terminate: true, reason: 'Waiting for external wake.' };
    if (current?.status === 'active' && mixed) return { block: true, reason: 'Call one Goal tool alone.' };
  });
  pi.on('tool_execution_start', ({ toolCallId }, _ctx) => {
    if (current?.status === 'active') started.set(toolCallId, revision);
  });
  pi.on('tool_execution_end', ({ toolCallId, toolName, isError }, ctx) => {
    const before = started.get(toolCallId);
    started.delete(toolCallId);
    if (before === undefined || current?.status !== 'active' || controls.includes(toolName) || (toolName === 'codemode' && !isError)) return;
    // Reporting a checklist is not evidence of work or grounds for more turns.
    if (toolName !== 'update_progress' && toolName !== 'codemode') {
      attempted = true;
      if (!isError) progress = true;
    }
    if (mutations.has(toolName) || isError) {
      revision++;
      save(ctx, { ...current, observation: undefined });
    } else if (checks.has(toolName) && before === revision) {
      save(ctx, { ...current, observation: toolName + ':' + toolCallId });
    }
  });

  pi.on('turn_end', (event, ctx) => {
    if (!current || !running(current) || event.outcome !== 'completed') return;
    workStreak = attempted && current.status === 'active' ? workStreak + 1 : 0;
    attempted = false;
    const idleTurns = progress ? 0 : current.idleTurns + 1;
    progress = false;
    // A control must be sent alone, after three completed attempts. Leave one
    // reporting turn on the idle boundary, never beyond the token or turn cap.
    const canReport = idleTurns === limits.idle && workStreak >= 3;
    const reason = current.budget && current.tokens >= current.budget ? 'Token budget reached'
      : current.turns >= limits.turns ? 'Automatic response limit reached'
      : current.status === 'active' && idleTurns >= limits.idle && !canReport ? 'No successful work' : undefined;
    if (reason) {
      pause(ctx, reason);
      if (event.toolResults.length || event.continue) ctx.abort();
    } else save(ctx, { ...current, idleTurns: current.status === 'waiting' ? 0 : idleTurns });
  });
  pi.on('agent_before_settle', (event, ctx) => {
    if (current?.status !== 'active') return;
    if (event.outcome !== 'completed') return pause(ctx, 'Run ' + event.outcome);
    if (!toolsAvailable()) return pause(ctx, 'Goal tools disabled');
    if (event.continue || ctx.hasPendingMessages()) return;
    return {
      continue: true, entries: [...event.entries, {
        type: 'custom_message', customType: 'pi-goal:continue', display: false,
        content: 'Continue the current objective. Verify unfinished requirements before reporting completion.',
      }],
    };
  });
  pi.on('agent_settled', (event, ctx) => {
    if (event.aborted) pause(ctx, 'Run aborted');
    else if (current?.status === 'active') pause(ctx, 'Run stopped without verification');
  });
  return () => [
    ...status(current).split('\n').map(clean),
    'Limits: ' + limits.turns + ' automatic responses · ' + limits.idle + ' without successful work',
    checklist(),
    ...(current && ['paused', 'blocked', 'waiting'].includes(current.status)
      ? ['Resolve any blocker, then /goal resume.'] : []),
  ].join('\n');
}

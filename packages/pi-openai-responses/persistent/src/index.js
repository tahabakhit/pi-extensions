import { instructions, persistentEffort, persistentRequest, policyFor, readCatalog } from './request.js';

const CLOCK = 'clock__curr_time';
const iso = ms => new Date(ms).toISOString();

export default function persistent(pi) {
  register(pi, readCatalog);
}

export function register(pi, catalog) {
  let task, timer, inFlightModel;
  const supported = model => model?.provider === 'openai-codex' && model.id === task?.model;
  const status = () => {
    if (!task) return 'Persistent off';
    if (!task?.started) return '∞ Persistent · next task';
    const minutes = Math.ceil(Math.max(0, task.deadline - Date.now()) / 60000);
    return '∞ Persistent · ' + Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm left';
  };
  function removeClock() {
    const active = pi.getActiveTools();
    if (active.includes(CLOCK)) pi.setActiveTools(active.filter(name => name !== CLOCK));
  }
  function reset(ctx) {
    if (!task) return;
    clearTimeout(timer);
    task = undefined;
    ctx.ui.setStatus('persistent', undefined);
    removeClock();
  }
  function tick(ctx) {
    if (!task?.started) return;
    const remaining = task.deadline - Date.now();
    if (remaining <= 0) {
      ctx.abort();
      reset(ctx);
      ctx.ui.notify('Persistent deadline reached. Stopped the run.', 'warning');
      return;
    }
    ctx.ui.setStatus('persistent', status());
    timer = setTimeout(() => tick(ctx), Math.min(30000, remaining));
    timer.unref();
  }

  pi.registerTool({
    name: CLOCK, label: 'UTC clock', defaultActive: false,
    description: 'Read current UTC time and the active task deadline.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async execute() {
      if (!task?.started) throw new Error('No persistent task is running.');
      const details = { current_time: iso(Date.now()), deadline: iso(task.deadline) };
      return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
    },
  });

  pi.registerCommand('persistent', {
    description: 'Toggle Astra persistent reasoning for the next run (on | off | status)',
    async handler(args, ctx) {
      const action = args.trim() || (task ? 'off' : 'on');
      if (action === 'status') {
        const elapsed = task?.started ? ' · ' + Math.floor((Date.now() - task.started) / 60000) + 'm elapsed' : '';
        return ctx.ui.notify(status() + elapsed, 'info');
      }
      if (action === 'off') {
        if (task?.started) ctx.abort();
        reset(ctx);
        return ctx.ui.notify(status(), 'info');
      }
      if (action !== 'on') return ctx.ui.notify('Usage: /persistent [on|off|status]', 'warning');
      if (task) return ctx.ui.notify(status(), 'info');
      let policy;
      try { policy = policyFor(ctx.model, catalog()); }
      catch { return ctx.ui.notify('Persistent off: refresh the local model catalog with Codex CLI.', 'warning'); }
      if (!policy) return ctx.ui.notify('Persistent off: select a supported Codex model and refresh the Codex catalog.', 'warning');
      if (!ctx.isIdle()) return ctx.ui.notify('Wait for the current task to finish.', 'warning');
      if (!pi.getAllTools().some(tool => tool.name === CLOCK && tool.exposure !== 'hidden')) {
        return ctx.ui.notify('Persistent off: allow clock__curr_time in your Pi tool selection.', 'warning');
      }
      task = { ...policy, steering: [], followUp: false };
      ctx.ui.setStatus('persistent', status());
      ctx.ui.notify('Persistent for next run only (up to 24h). May use substantial Codex quota. Use /persistent off to stop.', 'warning');
    },
  });

  pi.on('before_agent_start', (event, ctx) => {
    // Do not prune a restored loadout during session_start/tree: Pi would
    // discard deferred MCP tools that have not connected yet.
    // A preparation error can skip agent_settled. Never inherit its budget.
    if (task?.started) {
      reset(ctx);
      ctx.ui.notify('Previous persistent run did not settle. This run is ordinary.', 'warning');
      return;
    }
    if (!task) return removeClock();
    if (event.messageType === 'user') {
      // sendUserMessage is also a user-shaped run, but not user authorization.
      if (task.extensionInput) return removeClock();
      return begin(event, ctx);
    }
    removeClock();
    // Visible extension launches require fresh approval. Never spend an armed
    // task on a hidden notification or infer authorization from its type.
    if (event.messageType !== 'custom' || event.message?.display !== true ||
        !ctx.hasUI || ctx.mode !== 'tui') return;
    return confirmLaunch(event, ctx, task);
  });

  async function confirmLaunch(event, ctx, armed) {
    const allow = 'Use persistent reasoning for this request';
    // Pi exposes a message type, not a verified extension identity. Never display
    // the full payload (which may contain private context) in a permission title.
    const label = String(event.message.customType ?? '').slice(0, 64).replace(/[^a-zA-Z0-9_:.-]/g, '?');
    const choice = await ctx.ui.select('Request: ' + (label || 'custom') + ' · persistent reasoning can use substantial Codex quota',
      ['Run normally and keep armed', allow], { timeout: 10000, blockedKind: 'permission' });
    if (choice === allow && task === armed && !armed.started && !ctx.signal?.aborted) begin(event, ctx);
  }

  function begin(event, ctx) {
    if (!supported(ctx.model)) return reset(ctx);
    const active = pi.getActiveTools();
    if (!active.includes(CLOCK)) pi.setActiveTools([...active, CLOCK]);
    if (!pi.getActiveTools().includes(CLOCK) || event.systemPromptOptions.forceSystemPrompt !== undefined) {
      ctx.abort();
      reset(ctx);
      ctx.ui.notify('Run stopped: persistent mode requires its clock and a structured system prompt.', 'error');
      return;
    }
    task.started = Date.now();
    task.deadline = task.started + task.duration;
    task.initialUser = event.messageType === 'user';
    event.systemPromptOptions.sections.persistent_mode = instructions(task);
    tick(ctx);
  }
  pi.on('context_with_system', ({ messages }, ctx) => {
    if (ctx.model?.provider !== 'openai-codex') return;
    // Pi rebuilds effort updates from successful answers. Translate 0.1.0
    // history on replay only, even when the next task is ordinary.
    const sameModel = m => m.role === 'assistant' && m.provider === 'openai-codex' && m.model === ctx.model.id;
    const legacy = m => sameModel(m) && m.providerThinkingLevel === 'persistent';
    const replay = messages.some(legacy)
      ? messages.map(m => legacy(m) ? { ...m, providerThinkingLevel: persistentEffort } : m)
      : messages;
    if (task?.started && supported(ctx.model)) {
      task.previousEffort = replay.findLast(m => sameModel(m) && m.providerThinkingLevel &&
        m.content.length && !['error', 'aborted'].includes(m.stopReason))?.providerThinkingLevel;
    }
    if (replay !== messages) return { messages: replay };
  });
  pi.on('message_end', ({ message }) => {
    if (message.role !== 'assistant') return;
    // Selecting another model does not change a request already in flight.
    const issued = inFlightModel;
    inFlightModel = undefined;
    if (issued && message.provider === 'openai-codex' && message.model === issued &&
        !['error', 'aborted'].includes(message.stopReason)) {
      return { message: { ...message, providerThinkingLevel: persistentEffort } };
    }
  });
  pi.on('before_provider_request', ({ payload }, ctx) => {
    inFlightModel = undefined;
    if (!task?.started) return;
    if (!supported(ctx.model) || payload?.model !== task.model || !Array.isArray(payload.input)) {
      ctx.abort();
      reset(ctx);
      ctx.ui.notify('Unexpected persistent request. Run stopped.', 'error');
      return;
    }
    const now = Date.now();
    if (now >= task.deadline) {
      clearTimeout(timer);
      return tick(ctx);
    }
    inFlightModel = task.model;
    return persistentRequest(payload, task.previousEffort);
  });

  // Pi reports delivery mode at input time only, before template expansion
  // and image normalization. It drains steering ahead of queued follow-ups.
  function clearDelivery() {
    task.steering = [];
    task.followUp = false;
  }
  pi.on('input', ({ text, images, source, streamingBehavior }, ctx) => {
    if (!task) return;
    if (!streamingBehavior) {
      task.extensionInput = source === 'extension';
      return;
    }
    if (!ctx.hasPendingMessages()) clearDelivery();
    if (streamingBehavior === 'steer') task.steering.push({ text, image: !!images?.length });
    else if (streamingBehavior === 'followUp') task.followUp = true;
  });
  pi.on('message_start', ({ message }, ctx) => {
    if (!task?.started || message.role !== 'user') return;
    if (task.initialUser) {
      task.initialUser = false;
      return;
    }
    const text = typeof message.content === 'string' ? message.content :
      message.content.filter(p => p.type === 'text').map(p => p.text).join('');
    const pending = task.steering;
    let index = pending.findIndex(s => s.text === text);
    if (index < 0) index = pending.findIndex(s => s.image && text.startsWith(s.text + '\n\n'));
    if (index < 0 && (!task.followUp || ctx.hasPendingMessages())) {
      index = pending.findIndex(s => s.text.startsWith('/'));
    }
    if (index >= 0) pending.splice(index, 1);
    else {
      reset(ctx);
      ctx.ui.notify('Persistent off: next user message was not recognized as steering.', 'info');
    }
  });
  pi.on('turn_end', (event, ctx) => {
    if (!task?.started) return;
    if (!ctx.hasPendingMessages()) clearDelivery();
    // Retire before Pi snapshots the next loadout. A length/error can still
    // retry, and a non-terminal tool batch can continue the original task.
    if (task.followUp && !task.steering.length && !event.toolResults.length &&
        event.message.stopReason === 'stop') {
      reset(ctx);
      ctx.ui.notify('Persistent task complete. Queued follow-up uses normal reasoning.', 'info');
      return { entries: [...event.entries, {
        type: 'custom_message', customType: 'pi-persistent:end', display: false,
        content: 'Persistent mode has ended. The previous deadline and clock no longer apply.',
      }] };
    }
    // Commit reminders between complete tool batches, never at wire offsets.
    if (!task.refresh || !event.toolResults.length) return;
    const now = Date.now();
    if (now >= task.deadline || now - (task.lastReminder ?? task.started) < task.refresh) return;
    task.lastReminder = now;
    return { entries: [...event.entries, {
      type: 'custom_message', customType: 'pi-persistent:time', display: false,
      content: 'Time check: ' + iso(Date.now()) + '. Deadline unchanged: ' + iso(task.deadline) + '.',
    }] };
  });
  pi.on('session_tree', (_, ctx) => {
    // The new branch owns the restored loadout. Leave it intact until its first run.
    clearTimeout(timer);
    task = undefined;
    ctx.ui.setStatus('persistent', undefined);
  });
  pi.on('model_select', ({ model }, ctx) => { if (!supported(model)) reset(ctx); });
  pi.on('agent_settled', (_, ctx) => {
    inFlightModel = undefined;
    if (task?.started) reset(ctx);
    else if (task) clearDelivery();
  });
  pi.on('session_shutdown', (_, ctx) => reset(ctx));
}

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { readCatalog } from './persistent/src/request.js';

type Model = ExtensionContext['model'];
type Format = { type: 'json_schema'; name: string; strict: true; schema: object };

function capabilities(model: Model, catalog: typeof readCatalog) {
  if (!model) return;
  const url = model.baseUrl.replace(/\/$/, '');
  if (model.provider === 'openai-codex' && model.api === 'openai-codex-responses' &&
      url === 'https://chatgpt.com/backend-api') {
    try {
      const entry = catalog().models.find((m: { slug: string }) => m.slug === model.id);
      if (entry?.support_verbosity === true) return { verbosity: true, format: false };
    } catch { /* No local capability evidence. */ }
  }
  if (model.provider === 'openai' && model.api === 'openai-responses' &&
      url === 'https://api.openai.com/v1') {
    const verbosity = ['gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'gpt-5.4'].includes(model.id);
    if (verbosity || /^gpt-4\.1(?:-mini|-nano)?$/.test(model.id)) return { verbosity, format: true };
  }
}

// Reject accidental non-schemas locally. OpenAI validates the supported JSON Schema subset.
function parseFormat(raw: string): Format | undefined {
  if (raw.length > 16000) return;
  try {
    const schema = JSON.parse(raw);
    if (schema?.type !== 'object' || schema.additionalProperties !== false ||
        !schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties) ||
        !Array.isArray(schema.required)) return;
    const keys = Object.keys(schema.properties);
    if (keys.length !== schema.required.length || !keys.every(k => schema.required.includes(k))) return;
    return { type: 'json_schema', name: 'pi_output', strict: true, schema };
  } catch { return; }
}

export default function output(pi: ExtensionAPI, catalog = readCatalog) {
  let verbosity: string | undefined;
  let pending: Format | undefined;
  let active: Format | undefined;
  let initialUser = false;
  let extensionInput = false;
  let selected: Model;
  function reset() {
    selected = verbosity = pending = active = undefined;
  }
  pi.on('session_tree', reset);
  pi.on('session_shutdown', reset);
  pi.on('model_select', reset);
  pi.on('agent_settled', () => { active = undefined; });
  pi.on('input', ({ source, streamingBehavior }) => {
    if (!streamingBehavior) extensionInput = source === 'extension';
  });
  pi.on('before_agent_start', event => {
    active = undefined;
    if (event.messageType === 'user' && !extensionInput) {
      active = pending;
      pending = undefined;
      initialUser = true;
    }
  });
  pi.on('message_start', ({ message }) => {
    if (message.role !== 'user') return;
    if (!initialUser) active = undefined;
    initialUser = false;
  });

  pi.registerCommand('openai', {
    description: 'Responses output: status | verbosity low|medium|high|default | format <JSON schema>|off | reset',
    async handler(args, ctx) {
      const show = (text: string) => ctx.ui.notify(text, 'info');
      const command = args.trim();
      if (!ctx.isIdle() || ctx.hasPendingMessages()) return show('Wait for an idle session and empty queue.');
      if (command === 'reset') { reset(); return show('Responses output defaults restored.'); }
      const caps = capabilities(ctx.model, catalog);
      if (!caps) return show('No supported output overrides for this model and route.');
      const level = /^verbosity (low|medium|high|default)$/.exec(command);
      if (level && caps.verbosity) {
        verbosity = level[1] === 'default' ? undefined : level[1];
      } else if (command.startsWith('format ') && caps.format) {
        const raw = command.slice(7).trim();
        pending = raw === 'off' ? undefined : parseFormat(raw);
        if (!pending && raw !== 'off') return show('Format cleared. Supply a strict object schema with all keys required.');
      } else if (command && command !== 'status') {
        return show('Unsupported option. Use /openai status for available controls.');
      }
      selected = ctx.model;
      show('Verbosity: ' + (caps.verbosity ? verbosity ?? 'default' : 'unsupported') +
        ' · JSON schema: ' + (caps.format ? pending ? 'next user task' : 'off' : 'unsupported'));
    },
  });

  pi.on('before_provider_request', ({ payload }, ctx) => {
    if ((!verbosity && !active) || !selected || selected.id !== ctx.model?.id ||
        selected.provider !== ctx.model.provider || selected.api !== ctx.model.api ||
        selected.baseUrl !== ctx.model.baseUrl) return;
    const body = payload as { model?: string; input?: unknown; text?: { format?: unknown } };
    if (body?.model !== selected.id || !Array.isArray(body.input)) return;
    const text = { ...body.text };
    if (verbosity) Object.assign(text, { verbosity });
    if (active && !text.format) text.format = active;
    return { ...body, text };
  });
}

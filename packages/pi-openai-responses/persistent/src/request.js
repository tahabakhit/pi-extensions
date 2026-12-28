import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function readCatalog() {
  const dir = process.env.CODEX_HOME || join(homedir(), '.codex');
  return JSON.parse(readFileSync(join(dir, 'models_cache.json'), 'utf8'));
}

// Only use capability flags and bounded durations, never interpolate local catalog
// prose as developer instructions. A cached catalog is not proof of entitlement.
export function policyFor(model, catalog) {
  if (model?.provider !== 'openai-codex' || !model.compat?.supportsMidConvoEffort) return;
  const entry = catalog.models?.find(m => m.slug === model.id);
  if (!entry?.supports_reasoning_effort_updates ||
      !entry.supported_reasoning_levels?.some(level => level.effort === 'persistent')) return;
  const budget = entry.model_messages?.persistent_turn_budget;
  const seconds = budget?.budget_seconds;
  if (!Number.isSafeInteger(seconds) || seconds < 1) return;
  const refresh = budget.refresh_interval_seconds;
  return {
    model: model.id,
    duration: Math.min(seconds, 86400) * 1000,
    refresh: Number.isSafeInteger(refresh) && refresh > 0 && refresh < seconds ? refresh * 1000 : null,
  };
}

const iso = ms => new Date(ms).toISOString();

// Pi persists a named system section and its subsequent removal. This gives
// normal replay and pi-compact the same instructions without a private journal.
export function instructions(task) {
  return [
    'Persistent mode applies only to the initiating request, its steering and verification, never to a later separate task. It ends when the clock is withdrawn.',
    'Pursue the requested outcome through implementation and verification. Keep working through recoverable failures; investigate causes, reconsider assumptions and try alternative approaches.',
    'Report meaningful progress during long tasks. Ask only when blocked by missing information or required approval. Respect user steering, cancellations, scope and existing permissions.',
    'Before finishing, check the result against the user’s criteria. If another authorized step would materially improve or verify it, take it now and reassess. Report residual limitations honestly.',
    'Use clock__curr_time for UTC time (in Codemode: await tools.clock__curr_time({})).',
    'Started: ' + iso(task.started) + '. Finish by ' + iso(task.deadline) + '. Finish earlier when done or genuinely blocked; do not wait to use up time.',
  ].join('\n');
}

// Codex ModelInfo::resolve_reasoning_effort maps the catalog preset
// "persistent" to the Responses API value "disabled", including updates.
export const persistentEffort = 'disabled';

// Mirror Pi's effortBaseline: "initial" serialization. Only the pending effort
// is ours. message_end records it on the actual assistant message, so Pi itself
// reconstructs the prefix and emits a normal update when the task ends.
export function persistentRequest(body, previousEffort) {
  const input = [...body.input];
  const last = input.at(-1);
  if (last?.type === 'configuration_update' && last.reasoning?.effort) input.pop();
  if (!previousEffort) {
    return { ...body, input, reasoning: { ...body.reasoning, effort: persistentEffort } };
  }
  if (previousEffort !== persistentEffort) {
    input.push({ type: 'configuration_update', reasoning: { effort: persistentEffort } });
  }
  return { ...body, input };
}

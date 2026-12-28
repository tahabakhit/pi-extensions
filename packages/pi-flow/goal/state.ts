import { readFileSync } from 'node:fs';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export const entryType = 'pi-goal:v1';
export type Goal = {
  id: string;
  objective: string;
  status: 'active' | 'paused' | 'blocked' | 'complete' | 'waiting';
  tokens: number;
  budget?: number;
  turns: number;
  idleTurns: number;
  attempts: number;
  observation?: string;
  reason?: string;
  evidence?: string;
  repeatedTurns?: number;
  deadline?: number;
};

export function running(goal?: Goal) {
  return goal?.status === 'active' || goal?.status === 'waiting';
}

const count = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const validText = (text: unknown): text is string =>
  typeof text === 'string' && !!text.trim() && text.length <= 4000;

// Never search past a tombstone or invalid checkpoint. Never import permission to run.
export function restore(branch: SessionEntry[]): Goal | undefined {
  for (let i = branch.length - 1; i >= 0; --i) {
    const e = branch[i];
    if (e.type !== 'custom') continue;
    if (e.customType === entryType) {
      const g = e.data as Goal;
      if (!g || !validText(g.id) || !validText(g.objective) ||
          !['active', 'waiting', 'paused', 'blocked', 'complete'].includes(g.status) ||
          ![g.tokens, g.turns, g.attempts, g.idleTurns].every(count) ||
          (g.budget !== undefined && !count(g.budget)) ||
          (g.deadline !== undefined && (!count(g.deadline) || g.deadline > 8.64e15)) ||
          [g.observation, g.reason, g.evidence].some(v => v !== undefined && !validText(v))) return;
      return { ...g };
    }
    if (e.customType === 'goal-state' || e.customType === 'pi-self-setup-goal') {
      const data = e.data as any;
      const old = e.customType === 'goal-state' ? data?.goal : data;
      const ref = branch.slice(0, i).find(x => x.id === data?.objectiveEntryId);
      const base = ref?.type === 'custom' && ref.customType === 'goal-state' && (ref.data as any)?.goal;
      const objective = old?.text ?? old?.objective ?? (base && base.id === old?.id && base.text);
      if (!old || !validText(objective)) return;
      return {
        id: e.id, objective, status: old.status === 'complete' ? 'complete' : 'paused',
        reason: 'Imported legacy goal', turns: 0, attempts: 0, idleTurns: 0,
        tokens: count(old.tokensUsed) ? old.tokensUsed : 0,
        budget: count(old.tokenBudget) ? old.tokenBudget : undefined,
        evidence: validText(old.evidence) ? old.evidence : undefined,
      };
    }
  }
}

export const defaults = { turns: 25, idle: 3, wait: 300000 as number | null };
export function settings(path: string) {
  let data;
  try { data = JSON.parse(readFileSync(path, 'utf8')); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return defaults;
    throw err;
  }
  const profile = data.profile ?? 'standard';
  if (profile !== 'standard' && profile !== 'autonomous') throw Error('Unknown execution profile');
  const turns = data.continuationLimits?.automaticTurns ?? (profile === 'autonomous' ? 100 : defaults.turns);
  const idle = data.continuationLimits?.noProgressTurns ?? (profile === 'autonomous' ? 5 : defaults.idle);
  const wait = data.defaultWaitDelayMs === undefined ? defaults.wait : data.defaultWaitDelayMs;
  if (!count(turns) || !count(idle) || !idle ||
      (wait !== null && (!count(wait) || wait < 10000 || wait > 2147483647))) {
    throw Error('Invalid pi-goal.json limits');
  }
  return { turns, idle, wait };
}

export function parseObjective(input: string) {
  const match = /^(?:--tokens\s+(\d+(?:\.\d+)?)([km]?)\s+)?([\s\S]+)$/i.exec(input.trim());
  if (!match || match[3].startsWith('--') || match[3].length > 4000) return;
  const [, amount, suffix, objective] = match;
  if (!amount) return { objective };
  const scale = suffix.toLowerCase() === 'm' ? 1e6 : suffix ? 1000 : 1;
  const budget = Math.floor(Number(amount) * scale);
  if (count(budget) && budget) return { objective, budget };
}

export function contract(g: Goal) {
  return [
    'Goal mode is active. goal_id: ' + g.id,
    'Objective: ' + g.objective,
    'Stay within authorization. Finish independent work; run and inspect every required check after edits.',
    'Call one Goal tool alone with this goal_id. goal_complete requires a summary naming the checks and observed results. Never claim partial or unverified work.',
    'Do not block the whole objective for one dependency. Finish independent requirements and evaluate authorized alternatives. Never retry denied actions just to reach a count.',
    'Only use goal_blocked after at least three consecutive tool-backed turns establish the same external obstacle. Identify the remaining requirement, alternatives checked, evidence and required external action.',
    'Use goal_wait only after arranging an external wake or one safety deadline. Recheck external state on wake. Otherwise keep working.',
  ].join('\n');
}

export function plausible(summary: string) {
  return summary.trim().length >= 12 && summary.length <= 4000 &&
    !/^(?:all |everything (?:is )?)?(?:done|complete[d]?|finished)[.! ]*$/i.test(summary.trim()) &&
    !/\b(?:incomplete|unverified|unfinished|blocked|not (?:yet |fully )?(?:done|complete[d]?|verified|tested|run|finished)|(?:tests?|checks?|verification|build) (?:still )?(?:fail(?:ed|ing)?|skipped|pending)|did(?:n't| not) (?:test|verify|run))\b/i.test(summary);
}

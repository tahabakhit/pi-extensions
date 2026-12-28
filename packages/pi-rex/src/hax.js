import { readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { validUUID } from './cli.js';
import { pastePrompt } from './paste.js';

export function haxSpec(job, host, directory, patch) {
  const prompt = pastePrompt(job, patch);
  const command = [host.hax, '--raw', '--provider=' + job.target.provider, '--model=' + job.target.model];
  const env = { XDG_STATE_HOME: directory, HAX_PROGRAM_STATUS: 'on', HAX_NOTIFY: 'off', HAX_COMPACT_AUTO: 'off' };
  return { command, cwd: directory, env, label: 'Hax review ' + job.id.slice(0, 8), directory, prompt };
}

export async function haxTranscript(directory) {
  const base = join(directory, 'hax', 'sessions');
  if (await realpath(base) !== base) throw new Error('Unexpected Hax session path');
  const dirs = await readdir(base, { withFileTypes: true });
  if (dirs.length !== 1 || !dirs[0].isDirectory()) throw new Error('Unexpected Hax sessions');
  const folder = join(base, dirs[0].name);
  const files = (await readdir(folder)).filter(name => name.endsWith('.jsonl'));
  if (files.length !== 1) throw new Error('Expected one Hax transcript');
  return join(folder, files[0]);
}

export function haxTurn(status, bytes, job) {
  const uncertain = { state: 'uncertain' };
  if (status?.app !== 'hax' || status.id !== undefined || !['done', 'working'].includes(status.state) ||
      !Buffer.isBuffer(bytes) || bytes.length > 8 * 1024 * 1024 || bytes.at(-1) !== 10) return uncertain;
  let rows;
  try {
    const text = new TextDecoder('utf8', { fatal: true }).decode(bytes);
    rows = text.slice(0, -1).split('\n', 8).map(line => JSON.parse(line));
  } catch {
    return uncertain;
  }
  if (rows.slice(3).some(r => r?.kind === 'turn_boundary' || r?.kind === 'user')) return { state: 'taken-over' };
  const matches = r => r?.provider === job.target.provider && r.model === job.target.model;
  const [session, boundary, user] = rows;
  if (session?.type !== 'session' || session.version !== 1 || session.hax_version !== 'v0.8.0' ||
      !validUUID(session.id) || session.cwd !== job.directory || !matches(session) || boundary?.kind !== 'turn_boundary' ||
      user?.kind !== 'user' || user.text !== job.prompt || rows.some(r => r?.origin !== undefined)) return uncertain;
  if (status.state === 'working') return rows.length === 3 ? { state: 'working' } : uncertain;
  let i = 3;
  if (rows[i]?.kind === 'reasoning' && matches(rows[i])) i++;
  const [reply, usage, end] = rows.slice(i);
  if (rows.length !== i + 3 || reply?.kind !== 'assistant' || typeof reply.text !== 'string' ||
      !reply.text.trim() || !reply.text.isWellFormed() || usage?.kind !== 'turn_usage' || !matches(usage) ||
      !usage.usage || end?.type !== 'user_turn' || !Number.isSafeInteger(end.elapsed_ms)) return uncertain;
  // Hax v1 has no entry IDs. Bind the sole turn to the session and row.
  return { state: 'answered', turn: session.id, entry: session.id + ':' + i, answer: reply.text };
}

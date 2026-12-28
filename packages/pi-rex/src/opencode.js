import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { pastePrompt } from './paste.js';

const execute = promisify(execFile);
const uncertain = { state: 'uncertain' };

export function openCodeSpec(job, host, directory, patch) {
  const { provider, model } = job.target;
  const session = 'ses_' + job.id.replaceAll('-', '').slice(0, 26);
  const command = [host.opencode, '--standalone', '--session', session];
  const data = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  if (!isAbsolute(data)) throw new Error('Unexpected OpenCode data directory');
  // Keep the native auth and session database, but not a previous tab,
  // user config, project plugins or the automatic title request.
  const env = {
    XDG_DATA_HOME: data, XDG_STATE_HOME: directory, OPENCODE_CONFIG_DIR: join(directory, 'config'),
    OPENCODE_CONFIG: '', OPENCODE_CLI_CONFIG_CONTENT: '', OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_CONFIG_PROJECT_DISABLE: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: provider + '/' + model, enabled_providers: [provider], permission: { '*': 'deny' },
      agent: { title: { disable: true } },
    }),
  };
  return { command, cwd: directory, env, directory, openCodeID: session, prompt: pastePrompt(job, patch),
    label: 'OpenCode review ' + job.id.slice(0, 8) };
}

async function cli(job, args, maxBuffer = 65536) {
  const { command, env } = job.layout.block.options;
  if (await realpath(job.directory) !== job.directory) throw new Error('Unexpected review directory');
  const { stdout } = await execute(command[0], args, {
    cwd: job.directory, env: { ...process.env, ...env }, signal: job.controller.signal,
    timeout: 5000, maxBuffer, encoding: 'buffer',
  });
  return new TextDecoder('utf8', { fatal: true }).decode(stdout);
}

function selected(model, job) {
  return model?.providerID === job.target.provider && model.id === job.target.model && model.variant === 'default';
}

function matches(info, job) {
  return info?.id === job.openCodeID && info.location?.directory === job.directory &&
    info.agent === 'build' && !info.parentID && selected(info.model, job);
}

// Without an existing session the TUI can silently fall back to another
// model. Pin it before opening a pane. Never retry session.create.
export async function createOpenCode(job) {
  const { provider, model } = job.target;
  const models = await cli(job, ['models', '--standalone'], 1024 * 1024);
  if (!models.split(/\r?\n/).includes(provider + '/' + model)) return false;
  const input = { id: job.openCodeID, agent: 'build', model: { providerID: provider, id: model, variant: 'default' } };
  const result = JSON.parse(await cli(job, ['api', '--standalone', 'session.create', '--data', JSON.stringify(input)]));
  if (!matches(result.data, job)) throw new Error('Unconfirmed OpenCode session');
  return true;
}

export async function exportOpenCode(job) {
  return JSON.parse(await cli(job, ['session', 'export', '--standalone', job.openCodeID], 8 * 1024 * 1024));
}

export function emptyOpenCode(data, job) {
  return matches(data?.info, job) && !data.info.outcome && !data.info.time?.busy &&
    Array.isArray(data.messages) && data.messages.length === 0;
}

function exactInput(user, job) {
  // Expanding a multiline paste can add one trailing space.
  return user?.type === 'user' && !user.error && typeof user.id === 'string' && /^msg_[a-zA-Z0-9]+$/.test(user.id) &&
    (user.text === job.prompt || user.text === job.prompt + ' ') &&
    Array.isArray(user.files) && !user.files.length && Array.isArray(user.agents) && !user.agents.length;
}

export function workingOpenCode(data, job) {
  return matches(data?.info, job) && !data.info.outcome && Number.isSafeInteger(data.info.time?.busy) &&
    data.info.time.busy > 0 && Array.isArray(data.messages) && data.messages.length === 1 &&
    exactInput(data.messages[0], job);
}

// OpenCode 2.5.1 returns to idle after both success and failure. Only
// the export of the assigned session can attest to a finished answer.
export function openCodeTurn(data, job) {
  if (!matches(data?.info, job) || !Array.isArray(data.messages)) return uncertain;
  const { info, messages } = data;
  if (messages.slice(1).some(m => m?.type === 'user')) return { state: 'taken-over' };
  if (info.outcome === 'failed') return { state: 'failed' };
  const [user, reply, end] = messages;
  if (info.outcome !== 'succeeded' || messages.length !== 3 ||
      !messages.slice(1).every(m => typeof m?.id === 'string' && /^msg_[a-zA-Z0-9]+$/.test(m.id) && !m.error) ||
      new Set(messages.map(m => m.id)).size !== 3 || !exactInput(user, job) ||
      reply.type !== 'assistant' || reply.agent !== 'build' || !selected(reply.model, job) ||
      reply.finish !== 'stop' || reply.rawFinish !== 'stop' || !Number.isSafeInteger(reply.time?.completed) ||
      !Array.isArray(reply.content) || end.type !== 'idle' || end.outcome !== 'succeeded') return uncertain;
  let answer = '';
  for (const part of reply.content) {
    if (part?.type === 'reasoning') continue;
    if (part?.type !== 'text' || typeof part.text !== 'string') return uncertain;
    answer += part.text;
  }
  if (!answer.trim() || !answer.isWellFormed()) return uncertain;
  return { state: 'answered', turn: user.id, entry: reply.id, answer };
}

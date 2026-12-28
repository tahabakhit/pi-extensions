// One fresh Pi v3 session per review. The terminal status only tells us when
// to look. Never recover an answer from scrollback or the last line alone.
const readTools = new Set(['read', 'grep', 'find', 'ls']);
const uncertain = () => ({ state: 'uncertain' });

function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

export function piTurn(status, transcript, expected) {
  if (status?.app !== 'pi' || status.id !== undefined) return uncertain();
  if (status.state === 'blocked') return { state: 'blocked' };
  if (status.state === 'error') return { state: 'failed' };
  if (status.state === 'working' || status.state === 'idle') return { state: 'pending' };
  if (status.state !== 'done' || !Buffer.isBuffer(transcript) || transcript.length > 8 * 1024 * 1024 ||
      transcript.at(-1) !== 10) return uncertain();

  let text;
  try {
    text = new TextDecoder('utf8', { fatal: true }).decode(transcript);
  } catch {
    return uncertain();
  }
  // Parse one record at a time; a malformed tail must invalidate the whole turn.
  const lines = text.slice(0, -1).split('\n', 10001);
  if (lines.length > 10000) return uncertain();
  const header = parse(lines[0]);
  const { session, cwd, provider, model, prompt } = expected ?? {};
  if (![session, cwd, provider, model, prompt].every(value => typeof value === 'string' && value) ||
      header?.type !== 'session' || header.version !== 3 || header.parentSession !== undefined ||
      header.id !== session || header.cwd !== cwd) return uncertain();

  let parent = null;
  let turn;
  const seen = new Set();
  const calls = new Map();
  for (let i = 1; i < lines.length; i++) {
    const entry = parse(lines[i]);
    if (typeof entry?.id !== 'string' || !entry.id || seen.has(entry.id) || entry.parentId !== parent) return uncertain();
    seen.add(entry.id);
    parent = entry.id;
    if (!turn && entry.type === 'model_change' && entry.provider === provider && entry.modelId === model) continue;
    if (!turn && entry.type === 'thinking_level_change') continue;
    const message = entry.message;
    if (entry.type !== 'message' || !message) return uncertain();
    if (!turn && message.role === 'system') continue;
    const parts = message.content;
    if (message.role === 'user') {
      const text = Array.isArray(parts) && parts.length === 1 && parts[0]?.type === 'text' ? parts[0].text : parts;
      if (turn || text !== prompt) return { state: 'taken-over' };
      turn = entry.id;
      continue;
    }
    if (!turn) return uncertain();
    if (message.role === 'toolResult') {
      if (!calls.has(message.toolCallId) || calls.get(message.toolCallId) !== message.toolName) return uncertain();
      if (message.isError !== false) return { state: 'failed' };
      calls.delete(message.toolCallId);
      continue;
    }
    if (message.role !== 'assistant' || message.provider !== provider || message.model !== model ||
        calls.size || !Array.isArray(parts)) return uncertain();
    if (message.stopReason === 'toolUse') {
      if (expected.staged) return uncertain();
      for (const part of parts) {
        if (part?.type !== 'toolCall') continue;
        if (!readTools.has(part.name) || typeof part.id !== 'string' || !part.id || calls.has(part.id)) return uncertain();
        calls.set(part.id, part.name);
      }
      if (!calls.size) return uncertain();
      continue;
    }
    if (message.stopReason !== 'stop') return { state: 'failed' };
    // A second turn or any mutation after the final message invalidates
    // automatic collection, even if the old answer is still on screen.
    if (i !== lines.length - 1) {
      const next = parse(lines[i + 1]);
      return next?.message?.role === 'user' ? { state: 'taken-over' } : uncertain();
    }
    const visible = parts.filter(part => part?.type !== 'thinking');
    if (visible.some(part => part?.type !== 'text' || typeof part.text !== 'string')) return uncertain();
    const answer = visible.map(part => part.text).join('');
    if (!answer.trim() || !answer.isWellFormed()) return uncertain();
    return { state: 'answered', turn, entry: entry.id, answer };
  }
  return uncertain();
}

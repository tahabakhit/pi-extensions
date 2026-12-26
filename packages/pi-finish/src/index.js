// Finish gate: one extra turn per user prompt when the run would end with
// edits with no recognized check after them, or with a promise to act
// instead of the action.

// Pi's own tools plus pi-agent-ide's. Codemode's nested calls emit these
// events under the inner tool's name, so codemode needs no entry of its own.
export const MUTATING = new Set(['edit', 'write', 'replace', 'insert', 'delete', 'copy', 'move']);
export const CHECKING = new Set(['bash', 'powershell', 'remote_bash', 'remote_powershell']);

const PROMISE = /\b(?:i'll|i will|i'm going to|i am going to|let me)\s+(?:now\s+)?(?:run|implement|fix|update|add|create|write|check|verify|start|continue|proceed|apply|install|test|edit|commit|make|build)\b[^?]*$/i;
const VERIFIERS = [
  /^(?:npm|pnpm|bun|yarn)(?:\s+--prefix\s+\S+)?\s+(?:test\b|run\s+(?:test|check|lint|typecheck|build)\b)/,
  /^(?:go|cargo|deno)\s+(?:test|check|build|clippy|vet|fmt\s+--check)\b/,
  /^(?:node|bun|deno)\s+--(?:test|check)\b/,
  /^(?:(?:uv\s+run|python3?\s+-m)\s+)?(?:pytest|shellcheck|eslint|tsc)\b/,
  /^(?:ruff\s+check|pre-commit\s+run|git\s+diff(?:\s+--(?:cached|staged))?\s+--check)\b/,
];

function isVerification(command) {
  if (typeof command !== 'string' || /[|;\r\n]|(?<!&)&(?!&)|\s--dry-run(?:\s|$)/.test(command)) return false;
  const invocation = command.trimStart().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)+/, '');
  return VERIFIERS.some(pattern => pattern.test(invocation));
}

export function endsWithPromise(message) {
  if (message?.role !== 'assistant' || !Array.isArray(message.content)) return false;
  if (message.content.some((c) => c?.type === 'toolCall')) return false;
  const text = message.content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n');
  const tail = text.trim().slice(-300);
  return PROMISE.test(tail.split(/(?<=[.!?])\s+/).at(-1));
}

export default function finish(pi) {
  const unchecked = new Map();
  const calls = new Map();
  let nudged = false;

  const reset = () => {
    unchecked.clear();
    calls.clear();
    nudged = false;
  };
  pi.on('before_agent_start', (event) => {
    if (event.messageType === 'user') reset();
  });
  pi.on('session_tree', reset);

  // A verification can cover only the revisions already complete when it started.
  pi.on('tool_execution_start', ({ toolCallId, toolName, args }) => {
    if (MUTATING.has(toolName)) {
      const path = typeof args?.path === 'string' && args.path ? args.path : '(file)';
      // A shell: source feeds terminal input.
      if (!path.startsWith('shell:')) calls.set(toolCallId, path);
    } else if (unchecked.size && CHECKING.has(toolName) && isVerification(args?.command)) {
      calls.set(toolCallId, new Map(unchecked));
    }
  });
  pi.on('tool_execution_end', ({ toolCallId, isError }) => {
    const call = calls.get(toolCallId);
    calls.delete(toolCallId);
    if (isError || call === undefined) return;
    if (typeof call === 'string') {
      unchecked.set(call, Symbol());
      return;
    }
    for (const [path, revision] of call) {
      if (unchecked.get(path) === revision) unchecked.delete(path);
    }
  });

  pi.on('agent_before_settle', (event) => {
    if (nudged || event.outcome !== 'completed' || event.continue) return;
    let nudge;
    if (unchecked.size) {
      nudge = `Check the outstanding changes to ${[...unchecked.keys()].slice(0, 5).join(', ')}. If you already ran a relevant check or cannot run one, report the evidence or the gap. Then give the final report.`;
    } else if (endsWithPromise(event.context?.llmMessages?.at(-1))) {
      nudge = 'Your last message says what you will do next but does not do it. Do it now, or state what blocks you.';
    }
    if (!nudge) return;
    nudged = true;
    return {
      entries: [...event.entries, { type: 'custom_message', customType: 'pi-self-setup-finish', content: nudge, display: true }],
      continue: true,
    };
  });
}

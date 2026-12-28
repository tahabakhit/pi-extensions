import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { claudeTurn, opus } from '../src/claude.js';
import { reviewSpec } from '../src/review-files.js';

const id = randomUUID();
const patch = 'diff --git a/file b/file\n+private data\n';
const host = { agent: '/fixture/.pi/agent', claude: { version: '2.1.355', cli: '/opt/claude', config: '/fixture/.claude' } };
const job = { id, ...reviewSpec({ id, harness: 'claude', staged: true }, host, patch) };
const done = { app: 'claude-code', state: 'done' };

function transcript() {
  const common = { version: '2.1.355', sessionId: id };
  let parentUuid = null;
  const entry = (type, fields) => {
    const row = { ...common, parentUuid, type, uuid: randomUUID(), cwd: job.directory, isSidechain: false, ...fields };
    parentUuid = row.uuid;
    return row;
  };
  const request = { ...common, type: 'api-request', id: randomUUID(), params: { model: opus },
    shapeHash: 'fixture', querySource: 'repl_main_thread' };
  const part = (apiBlockIndex, content) => entry('assistant', { apiBlockIndex, requestRef: request.id,
    requestedModel: opus, madeBy: 'model', message: { role: 'assistant', model: opus, stop_reason: 'end_turn', content } });
  return [
    entry('user', { message: { role: 'user', content: job.prompt } }),
    entry('attachment', { attachment: { type: 'file', filename: job.file, content: { type: 'text',
      file: { filePath: job.file, content: patch, numLines: 3, totalLines: 3, startLine: 1 } } } }),
    { ...common, type: 'api-request-shape', shapeHash: 'fixture', shape: { tools: [] } },
    request,
    part(0, [{ type: 'thinking', thinking: 'private' }]),
    part(1, [{ type: 'text', text: 'Finding' }]),
    entry('system', { subtype: 'turn_duration' }),
    { type: 'last-prompt', leafUuid: parentUuid, sessionId: id },
  ];
}

const log = rows => Buffer.from(rows.map(row => JSON.stringify(row)).join('\n') + '\n');

test('Opus uses a private working directory, pinned model, manual permissions and no model tools', () => {
  const { cwd, shell, command } = job.layout.block.options;
  assert.equal(cwd, '/fixture/.pi/agent/rex-reviews/' + id);
  assert.equal(shell, 'none');
  assert.equal(command[0], host.claude.cli);
  assert.ok(command.includes('--restricted') && command.includes('--safe-mode') && command.includes('--strict-mcp-config'));
  assert.equal(command[command.indexOf('--model') + 1], 'claude-opus-5-6');
  assert.equal(command[command.indexOf('--tools') + 1], '');
  assert.equal(command[command.indexOf('--permission-mode') + 1], 'manual');
  assert.ok(!command.includes('--print') && !command.includes('--bare'));
  assert.match(command.at(-1), /@patch.txt/);
  assert.doesNotMatch(JSON.stringify(command), /private data/);
});

test('Claude collector requires the completed main turn, including all content blocks, but omits thinking', () => {
  const rows = transcript();
  assert.deepEqual(claudeTurn(done, log(rows), job),
    { state: 'answered', answer: 'Finding', turn: rows[0].uuid, entry: rows[5].uuid });
  assert.deepEqual(claudeTurn(done, log(rows.slice(0, 6)), job), { state: 'uncertain' });
  assert.deepEqual(claudeTurn(done, log([...rows, transcript()[0]]), job), { state: 'taken-over' });
  assert.deepEqual(claudeTurn(done, log(rows).subarray(0, -1), job), { state: 'uncertain' });
  assert.deepEqual(claudeTurn({ ...done, app: 'pi' }, log(rows), job), { state: 'uncertain' });
});

test('Claude rejects model retries, unexpected tools, invalid attachment, unrelated session and partial results', () => {
  for (const change of [
    rows => rows[0].version = '2.1.358',
    rows => rows[0].message.content = 'different',
    rows => rows[1].attachment.content.file.content = 'partial',
    rows => rows[1].attachment.content.file.totalLines++,
    rows => rows[2].shape.tools.push({ name: 'Bash' }),
    rows => rows[3].params.model = 'older',
    rows => rows.splice(4, 0, { ...rows[3], id: randomUUID() }),
    rows => rows[4].sessionId = randomUUID(),
    rows => rows[5].message.stop_reason = 'max_tokens',
    rows => rows[5].message.model = 'older',
    rows => rows[5].requestRef = randomUUID(),
    rows => rows[5].apiBlockIndex++,
    rows => rows[5].isSidechain = true,
    rows => rows[5].parentUuid = randomUUID(),
    rows => rows[5].message.content.push({ type: 'tool_use' }),
    rows => rows[6].subtype = 'error',
    rows => rows[7].leafUuid = randomUUID(),
  ]) {
    const rows = transcript();
    change(rows);
    assert.deepEqual(claudeTurn(done, log(rows), job), { state: 'uncertain' }, String(change));
  }
});

test('Claude Code pins the launch version and recovers older checkpoints after a CLI upgrade', () => {
  const upgraded = { ...host, claude: { ...host.claude, version: '2.1.358' } };
  const spec = (runtime, extra) => reviewSpec({ id, harness: 'claude', staged: true, ...extra }, runtime, patch);
  const current = { id, ...spec(upgraded) };
  const old = { id, ...spec(upgraded, { recovering: true }) };
  assert.equal(current.claudeVersion, '2.1.358');
  assert.equal(old.claudeVersion, '2.1.355');
  const data = log(transcript());
  assert.equal(claudeTurn(done, data, current).state, 'uncertain');
  assert.equal(claudeTurn(done, data, old).state, 'answered');
  assert.throws(() => spec({ ...host, claude: { version: '2.1.359' } }), /Unsupported/);
});

test('Claude interruption requires an exact pending request, not merely working status', () => {
  const read = rows => claudeTurn({ ...done, state: 'working' }, log(rows), job).state;
  const pending = transcript().slice(0, 4);
  assert.equal(read(pending), 'working');
  assert.equal(read(pending.slice(0, 3)), 'uncertain');
  assert.equal(read(transcript()), 'uncertain');
  assert.equal(read([...pending, transcript()[0]]), 'taken-over');
  assert.equal(read([...pending, pending.at(-1)]), 'uncertain');
  pending[1].attachment.content.file.content += 'drift';
  assert.equal(read(pending), 'uncertain');
});

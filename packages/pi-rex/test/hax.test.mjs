import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { haxSpec, haxTurn } from '../src/hax.js';

const job = { id: randomUUID(), target: { provider: 'openai-compatible', model: 'fixture' } };
const host = { hax: '/fixture/hax' };
const spec = haxSpec(job, host, '/fixture', 'diff --git a/x b/x\n+x\n');
const status = { app: 'hax', state: 'done' };
const names = job.target;
const session = randomUUID();

function rows() {
  return [
    { type: 'session', version: 1, hax_version: 'v0.8.0', id: session, cwd: spec.directory, ...names },
    { kind: 'turn_boundary' },
    { kind: 'user', text: spec.prompt },
    { kind: 'reasoning', reasoning_text: 'private', ...names },
    { kind: 'assistant', text: 'finding' },
    { kind: 'turn_usage', usage: { elapsed_ms: 10 }, ...names },
    { type: 'user_turn', elapsed_ms: 11 },
  ];
}

const log = entries => Buffer.from(entries.map(e => JSON.stringify(e)).join('\n') + '\n');
const read = data => haxTurn(status, data, { ...job, ...spec });

test('Hax raw paste rejects terminal controls but keeps tabs and newlines', () => {
  for (const control of ['\x1b[201~', '\r', '\x03', '\u009b', '\x7f']) {
    assert.throws(() => haxSpec(job, host, '/fixture', '+' + control), /Unsafe terminal paste/);
  }
  assert.ok(haxSpec(job, host, '/fixture', '+a\tb\nc').prompt.includes('+a\tb\nc'));
});

test('Hax requires one exact completed raw turn and omits reasoning', () => {
  const entries = rows();
  assert.deepEqual(read(log(entries)), { state: 'answered', turn: session, entry: session + ':4', answer: 'finding' });
  entries.splice(3, 1);
  assert.deepEqual(read(log(entries)), { state: 'answered', turn: session, entry: session + ':3', answer: 'finding' });
  assert.equal(read(log([...entries, { kind: 'turn_boundary' }])).state, 'taken-over');
  assert.equal(read(log(entries).subarray(0, -1)).state, 'uncertain');
});

test('Hax never accepts mismatched, interrupted, compacted or incomplete turns', () => {
  for (const change of [
    r => r[0].id = 'invalid',
    r => r[0].cwd += '/other',
    r => r[0].provider = 'other',
    r => r[2].text += 'steering',
    r => r[3].kind = 'tool_call',
    r => r[4].origin = 'interrupted',
    r => r[4].text = ' ',
    r => r[5].origin = 'compaction',
    r => r[5].model = 'other',
    r => r.pop(),
  ]) {
    const entries = rows();
    change(entries);
    assert.equal(read(log(entries)).state, 'uncertain', String(change));
  }
});

test('Hax interruption requires just the original session, turn boundary and exact user input', () => {
  const active = entries => haxTurn({ ...status, state: 'working' }, log(entries), { ...job, ...spec }).state;
  const pending = rows().slice(0, 3);
  assert.equal(active(pending), 'working');
  assert.equal(active(rows()), 'uncertain');
  assert.equal(active([...pending, { kind: 'user' }]), 'taken-over');
  pending[2].text += 'follow up';
  assert.equal(active(pending), 'uncertain');
});

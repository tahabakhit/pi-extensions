import assert from 'node:assert/strict';
import test from 'node:test';
import { piTurn } from '../src/pi-turn.js';

const expected = { session: 'review-1', cwd: '/repo', provider: 'mock', model: 'fixture', prompt: 'Review patch 1' };
const done = { app: 'pi', state: 'done' };
const header = { type: 'session', version: 3, id: expected.session, cwd: expected.cwd };
const user = { role: 'user', content: expected.prompt };
const final = { role: 'assistant', provider: 'mock', model: 'fixture', stopReason: 'stop',
  content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: 'Finding' }] };
const call = { ...final, stopReason: 'toolUse', content: [{ type: 'toolCall', name: 'read', id: 'c' }] };
const result = { role: 'toolResult', toolCallId: 'c', toolName: 'read', isError: false };

function log(...messages) {
  const entries = messages.map((message, i) => ({
    type: 'message', message, id: String(i), parentId: i ? String(i - 1) : null,
  }));
  return Buffer.from([header, ...entries].map(value => JSON.stringify(value)).join('\n') + '\n');
}

test('only the complete final text of the matching Pi turn is returned', () => {
  const data = log(user, call, result, final);
  assert.deepEqual(piTurn(done, data, expected), { state: 'answered', turn: '0', entry: '3', answer: 'Finding' });
  for (const key of Object.keys(expected)) {
    const response = piTurn(done, data, { ...expected, [key]: 'other' });
    assert.deepEqual(response, { state: key === 'prompt' ? 'taken-over' : 'uncertain' });
  }
});

test('blocked, stale, missing or unrelated status cannot yield an answer', () => {
  for (const [status, state] of [
    [{ app: 'pi', state: 'idle' }, 'pending'], [{ app: 'pi', state: 'working' }, 'pending'],
    [{ app: 'pi', state: 'blocked', kind: 'permission' }, 'blocked'], [{ app: 'pi', state: 'error' }, 'failed'],
    [{ ...done, id: 'child' }, 'uncertain'], [{ ...done, app: 'other' }, 'uncertain'], [undefined, 'uncertain'],
  ]) assert.deepEqual(piTurn(status, log(user, final), expected), { state });
  for (const data of [undefined, log(), log(user), log(user, call, result)]) {
    assert.deepEqual(piTurn(done, data, expected), { state: 'uncertain' });
  }
});

test('invalid, partial or forked logs cannot return an earlier answer', () => {
  const data = log(user, final);
  for (const bytes of [
    Buffer.alloc(8 * 1024 * 1024 + 1, 10), Buffer.from('0\n'.repeat(10001)),
    data.subarray(0, -1), Buffer.concat([data, Buffer.from('{"type":')]), Buffer.from('invalid\n'),
    Buffer.from(data.toString().replace('Finding', '\u0000')), Buffer.concat([data, Buffer.from([255, 10])]),
    Buffer.from(data.toString().replace('"parentId":"0"', '"parentId":null')),
    Buffer.from(data.toString().replace('"id":"1"', '"id":"0"')),
    Buffer.from(data.toString().replace('"version":3', '"version":3,"parentSession":"old"')),
    log(user, { ...final, content: [] }), log(user, { ...final, content: call.content }),
    log(user, final, final),
    log(user, { ...call, content: [{ ...call.content[0], name: 'bash' }] }, result, final),
    log(user, call, final), log(user, result, final), log(user, call, { ...result, toolName: 'bash' }, final),
  ]) assert.deepEqual(piTurn(done, bytes, expected), { state: 'uncertain' });
  assert.deepEqual(piTurn(done, log(user, final, user, final), expected), { state: 'taken-over' });
});

test('failed tools, cancellation and token limits are not successful reviews', () => {
  for (const stopReason of ['aborted', 'error', 'length']) {
    assert.deepEqual(piTurn(done, log(user, { ...final, stopReason }), expected), { state: 'failed' });
  }
  const denied = log(user, call, { ...result, isError: true }, final);
  assert.deepEqual(piTurn(done, denied, expected), { state: 'failed' });
});

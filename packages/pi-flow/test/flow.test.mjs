import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settings } from '../goal/state.ts';

test('higher limits require explicit opt-in and never override custom caps', t => {
  const home = mkdtempSync(join(tmpdir(), 'flow-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const path = join(home, 'pi-goal.json');
  assert.equal(settings(path).turns, 25);
  writeFileSync(path, '{"profile":"autonomous"}');
  assert.deepEqual(settings(path), { turns: 100, idle: 5, wait: 300000 });
  writeFileSync(path, '{"profile":"autonomous","continuationLimits":{"automaticTurns":0}}');
  assert.equal(settings(path).turns, 0);
  writeFileSync(path, '{"profile":"unlimited"}');
  assert.throws(() => settings(path));
});

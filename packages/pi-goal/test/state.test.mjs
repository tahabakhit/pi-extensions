import test from 'node:test';
import assert from 'node:assert/strict';
import { entryType, parseObjective, restore, plausible } from '../state.ts';

test('strict budgets and objective length', () => {
  assert.deepEqual(parseObjective('--tokens 1.5M check\nresult'), { objective: 'check\nresult', budget: 1500000 });
  for (const bad of ['', '--tokens', '--tokens 10', '--tokens 0 work', '--tokens 5z work',
    '--tokens 99999999999999999 work', 'a'.repeat(4001)]) assert.equal(parseObjective(bad), undefined);
  for (const bad of ['done', 'everything is done.', 'Build failed, cannot continue', 'tests still failing']) {
    assert.equal(plausible(bad), false);
  }
});

test('same-branch legacy reference, compaction, tombstone and invalid state', () => {
  const goal = { id: 'one', status: 'active', text: 'Verify fixture', tokenBudget: 20, tokensUsed: 8 };
  const old = { id: 'a', type: 'custom', customType: 'goal-state', data: { goal } };
  const ref = { ...old, id: 'b', data: { objectiveEntryId: 'a', goal: { ...goal, text: undefined, tokensUsed: 12 } } };
  assert.equal(restore([ref]), undefined);
  const imported = restore([old, { type: 'compaction' }, ref]);
  assert.equal(imported.status, 'paused');
  assert.equal(imported.tokens, 12);
  assert.equal(imported.budget, 20);
  const entry = { type: 'custom', customType: entryType, data: imported };
  assert.deepEqual(restore([old, entry, { type: 'compaction' }]), imported);
  for (const data of [null, {}, { ...imported, status: 'unknown' }, { ...imported, tokens: -1 }]) {
    assert.equal(restore([old, entry, { ...entry, data }]), undefined);
  }
  const personal = { ...old, customType: 'pi-self-setup-goal', data: { objective: 'Old', status: 'complete' } };
  assert.equal(restore([personal]).status, 'complete');
});

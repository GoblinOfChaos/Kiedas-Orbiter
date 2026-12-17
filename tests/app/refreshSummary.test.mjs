import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshOutcome } from '../../src/lib/logging/refreshOutcome.js';

test('a refresh with no failed steps is successful', () => {
  assert.equal(refreshOutcome('Updated 0 files'), 'success');
  assert.equal(refreshOutcome('Updated 12 files'), 'success');
  assert.equal(refreshOutcome(''), 'success');
  assert.equal(refreshOutcome('Other command completed'), 'success');
});

test('one failed step is partial, including a saved-copy fallback', () => {
  assert.equal(refreshOutcome('Updated 3 files; 1 step failed: locale upgrades'), 'partial');
  assert.equal(refreshOutcome('Updated 3 files; 1 step failed: relics/arcanes (used saved copy)'), 'partial');
});

test('multiple failed steps are partial', () => {
  assert.equal(refreshOutcome('Updated 3 files; 2 steps failed: DE Warframes, locale upgrades'), 'partial');
});

test('non-string results keep the success outcome', () => {
  for (const result of [undefined, null, 0, 12, false, true, {}, [], { message: '1 step failed:' }, [' steps failed:']]) {
    assert.equal(refreshOutcome(result), 'success');
  }
});

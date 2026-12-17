import test from 'node:test';
import assert from 'node:assert/strict';
import { cosmeticsPanelTop } from '../../src/lib/sidePanelRoom.js';

test('only a side-by-side panel on a short window starts below the measured title', () => {
  assert.equal(cosmeticsPanelTop(560, true, 116), 116);
  assert.equal(cosmeticsPanelTop(639, true, 150), 150);
  assert.equal(cosmeticsPanelTop(640, true, 116), 0);
  assert.equal(cosmeticsPanelTop(560, false, 116), 0);
  assert.equal(cosmeticsPanelTop(560, true, 0), 0);
});

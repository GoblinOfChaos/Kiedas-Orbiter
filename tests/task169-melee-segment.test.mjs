import test from 'node:test';
import assert from 'node:assert/strict';
import { isExcludedInventoryResourceEntry } from '../src/lib/inventoryParser.js';

test('Melee Upgrade Segment is allowed while other ship features remain excluded', () => {
  const entry = { parentName: '/Lotus/Types/Items/ShipFeatureItems/ShipFeatureItem' };
  assert.equal(isExcludedInventoryResourceEntry(entry, '/Lotus/Types/Items/ShipFeatureItems/ArsenalMeleeFeatureItem'), false);
  assert.equal(isExcludedInventoryResourceEntry(entry, '/Lotus/Types/Items/ShipFeatureItems/ArsenalFeatureItem'), true);
});

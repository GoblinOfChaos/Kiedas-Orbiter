import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isExcludedInventoryResourceEntry, PLACEHOLDER_EXCEPTION_UNIQUE_NAMES } from '../src/lib/inventoryParser.js';

const TEST_FORMA = '/Lotus/Types/Items/MiscItems/FormaOmega';
const FORMA = '/Lotus/Types/Items/MiscItems/Forma';
const STANCE_FORMA = '/Lotus/Types/Items/MiscItems/FormaStance';
const UMBRA_FORMA = '/Lotus/Types/Items/MiscItems/FormaUmbra';

test('TEST FORMA (FormaOmega) is excluded from inventory resources', () => {
  assert.equal(
    PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(TEST_FORMA),
    true,
    'FormaOmega should be in PLACEHOLDER_EXCEPTION_UNIQUE_NAMES'
  );
});

test('TEST FORMA (FormaOmega) is excluded by isExcludedInventoryResourceEntry', () => {
  assert.equal(
    isExcludedInventoryResourceEntry({ uniqueName: TEST_FORMA }, TEST_FORMA),
    true,
    'FormaOmega should be excluded'
  );
});

test('normal Forma variants are not excluded', () => {
  assert.equal(
    isExcludedInventoryResourceEntry({ uniqueName: FORMA }, FORMA),
    false,
    'Forma should not be excluded'
  );
  assert.equal(
    isExcludedInventoryResourceEntry({ uniqueName: STANCE_FORMA }, STANCE_FORMA),
    false,
    'FormaStance (Stance Forma) should not be excluded'
  );
  assert.equal(
    isExcludedInventoryResourceEntry({ uniqueName: UMBRA_FORMA }, UMBRA_FORMA),
    false,
    'FormaUmbra (Umbra Forma) should not be excluded'
  );
});

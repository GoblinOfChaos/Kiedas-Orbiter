import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isExcludedInventoryResourceEntry, PLACEHOLDER_EXCEPTION_UNIQUE_NAMES } from '../src/lib/inventoryParser.js';

test('Arsenal slot purchase items are excluded from inventory resources', () => {
  const modSlot = '/Lotus/Types/Items/MiscItems/ModSlotUnlocker';
  const customizationSlot = '/Lotus/Types/Items/MiscItems/CustomizationSlotUnlocker';
  assert.equal(
    PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(modSlot),
    true,
    'ModSlotUnlocker should be in PLACEHOLDER_EXCEPTION_UNIQUE_NAMES'
  );
  assert.equal(
    PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(customizationSlot),
    true,
    'CustomizationSlotUnlocker should be in PLACEHOLDER_EXCEPTION_UNIQUE_NAMES'
  );
  assert.equal(
    isExcludedInventoryResourceEntry({ uniqueName: modSlot }, modSlot),
    true,
    'ModSlotUnlocker should be excluded'
  );
  assert.equal(
    isExcludedInventoryResourceEntry({ uniqueName: customizationSlot }, customizationSlot),
    true,
    'CustomizationSlotUnlocker should be excluded'
  );
});

test('an ordinary resource is NOT excluded', () => {
  const forma = '/Lotus/Types/Items/MiscItems/Forma';
  assert.equal(
    isExcludedInventoryResourceEntry({ uniqueName: forma }, forma),
    false,
    'Forma should not be excluded'
  );
});

test('Health Restore (Small) is on the hide list', () => {
  const small = '/Lotus/Types/Restoratives/SelfHealSmall';
  assert.equal(PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(small), true);
  assert.equal(isExcludedInventoryResourceEntry({ uniqueName: small }, small), true);
  const large = '/Lotus/Types/Restoratives/SelfHealLarge';
  assert.equal(PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(large), false, 'the available size must stay visible');
});

test('Shield Restore (Small) is on the hide list, the squad version is not', () => {
  const shield = '/Lotus/Types/Restoratives/SelfShieldHeal';
  assert.equal(PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(shield), true);
  assert.equal(isExcludedInventoryResourceEntry({ uniqueName: shield }, shield), true);
  assert.equal(PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has('/Lotus/Types/Restoratives/TeamHeal'), false);
});

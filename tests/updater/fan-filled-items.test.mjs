import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRuntimeExportBundle } from '../../src/lib/exportBundle.js'

// Owner's order 2026-12-16: an item taken from the fan items list must be marked.
test('a weapon filled from the fan items list is listed as fan-filled; official ones are not', () => {
  const exports = {
    ExportWeapons: { '/Lotus/Weapons/Official/Gun': { name: 'Official Gun', productCategory: 'LongGuns' } },
    WFCD_Primary: [
      { uniqueName: '/Lotus/Weapons/Official/Gun', name: 'Official Gun', productCategory: 'LongGuns' },
      { uniqueName: '/Lotus/Weapons/New/FanGun', name: 'Fan Gun', productCategory: 'LongGuns' },
    ],
  }
  const bundle = buildRuntimeExportBundle({ exports })
  assert.ok(bundle.ExportWeapons['/Lotus/Weapons/New/FanGun'], 'the gap is filled')
  assert.deepEqual(bundle.FanFilledItems, ['/Lotus/Weapons/New/FanGun'])
  // A second pass (the app runs the bundle twice) keeps the list.
  assert.deepEqual(buildRuntimeExportBundle({ exports: bundle }).FanFilledItems, ['/Lotus/Weapons/New/FanGun'])
})

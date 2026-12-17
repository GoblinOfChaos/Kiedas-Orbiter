import test from 'node:test'
import assert from 'node:assert/strict'
import { kindOfSource, bestKind, KIND_ORDER } from '../../scripts/updater/way-to-get.mjs'

test('each source is sorted into the fixed order by where it came from', () => {
  assert.equal(kindOfSource({ type: 'mission', source: 'de' }), 'official drop page')
  assert.equal(kindOfSource({ type: 'relic', source: 'DE export (ExportRelics/ExportRewards)' }), 'official game data')
  assert.equal(kindOfSource({ type: 'non-drop', source: 'DE export vendor manifest /Lotus/Types/Game/VendorManifests/Solaris/NightcapVendorManifest' }), 'official game data')
  assert.equal(kindOfSource({ type: 'non-drop', source: 'Warframe Wiki (https://wiki.warframe.com/w/Nonono)' }), 'wiki')
  assert.equal(kindOfSource({ type: 'override', source: 'manual override' }), 'hand note')
  assert.equal(kindOfSource({ type: 'mission', source: 'warframe-items' }), 'community copy')
  assert.equal(kindOfSource({ type: 'unresearched' }), null)
})

test('an item takes the first kind in the order; nothing real means source unknown', () => {
  assert.deepEqual(KIND_ORDER, ['official drop page', 'official game data', 'wiki', 'hand note', 'community copy', 'other'])
  assert.equal(bestKind([{ type: 'non-drop', source: 'Warframe Wiki' }, { type: 'mission', source: 'de' }]), 'official drop page')
  assert.equal(bestKind([{ type: 'unresearched' }]), 'source unknown')
  assert.equal(bestKind([]), 'source unknown')
  assert.equal(bestKind([{ type: 'x', source: 'something new' }]), 'other')
})

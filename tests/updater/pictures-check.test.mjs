import test from 'node:test'
import assert from 'node:assert/strict'
import { checkPictures } from '../../scripts/updater/pictures-check.mjs'

const records = [
  { category: 'ExportWarframes', uniqueName: '/Lotus/F/Ash', name: 'Ash' },
  { category: 'ExportWeapons', uniqueName: '/Lotus/W/New', name: 'New Gun' },
  { category: 'ExportWeapons', uniqueName: '/Lotus/W/Old', name: 'Old Gun' },
  { category: 'ExportRegions', uniqueName: 'SolNode1', name: 'Node' },
  { category: 'ExportManifest', uniqueName: '/Lotus/F/Ash', name: '/Lotus/F/Ash' },
]
const manifest = [
  { uniqueName: '/Lotus/F/Ash', textureLocation: '/Lotus/Ash.png!00_abc' },
  { uniqueName: '/Lotus/W/Old', textureLocation: '/Lotus/Old.png' }, // no content mark = cannot be fetched
]

test('an item with no usable official picture is listed; map nodes and manifest rows are ignored', () => {
  const r = checkPictures(records, manifest, null)
  assert.deepEqual(r.noPicture.map((e) => e.uniqueName).sort(), ['/Lotus/W/New', '/Lotus/W/Old'])
  assert.equal(r.checked, 3)
})

test('first run reports nothing as new; a later run reports only items that lost or never had a picture since last time', () => {
  const first = checkPictures(records, manifest, null)
  assert.deepEqual(first.newlyNoPicture, [])
  const again = checkPictures(records, manifest, first.saved)
  assert.deepEqual(again.newlyNoPicture, [])
  const withNew = [...records, { category: 'ExportWeapons', uniqueName: '/Lotus/W/Newest', name: 'Newest' }]
  const later = checkPictures(withNew, manifest, first.saved)
  assert.deepEqual(later.newlyNoPicture.map((e) => e.name), ['Newest'])
})

test('an item that gets its picture drops out of the saved list', () => {
  const first = checkPictures(records, manifest, null)
  const fixed = [...manifest, { uniqueName: '/Lotus/W/New', textureLocation: '/Lotus/New.png!00_zzz' }]
  const later = checkPictures(records, fixed, first.saved)
  assert.ok(!later.saved.includes('/Lotus/W/New'))
})

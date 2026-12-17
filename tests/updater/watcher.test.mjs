import test from 'node:test'
import assert from 'node:assert/strict'
import { compareIndex } from '../../scripts/updater/watcher.mjs'

const A = 'ExportWeapons_en.json!00_a\nExportCustoms_en.json!00_c\n'

test('first run counts everything as new and changed', () => {
  const r = compareIndex(A, null)
  assert.equal(r.changed, true)
  assert.deepEqual(r.newFiles, ['ExportCustoms_en.json', 'ExportWeapons_en.json'])
})

test('same index means unchanged', () => {
  const first = compareIndex(A, null)
  const again = compareIndex(A, { fingerprint: first.fingerprint, files: first.files })
  assert.equal(again.changed, false)
  assert.deepEqual([again.changedFiles, again.newFiles, again.goneFiles], [[], [], []])
})

test('line order does not matter', () => {
  const first = compareIndex(A, null)
  const swapped = 'ExportCustoms_en.json!00_c\nExportWeapons_en.json!00_a\n'
  assert.equal(compareIndex(swapped, first).changed, false)
})

test('reports changed, new and gone files', () => {
  const first = compareIndex(A, null)
  const next = 'ExportWeapons_en.json!00_b\nExportBrandNew_en.json!00_n\n'
  const r = compareIndex(next, first)
  assert.equal(r.changed, true)
  assert.deepEqual(r.changedFiles, ['ExportWeapons_en.json'])
  assert.deepEqual(r.newFiles, ['ExportBrandNew_en.json'])
  assert.deepEqual(r.goneFiles, ['ExportCustoms_en.json'])
})

test('the official drop page and the fan drop list are watched like data files', async () => {
  const { sourceMarkLines } = await import('../../scripts/updater/watcher.mjs')
  const before = compareIndex(A + sourceMarkLines({ dropPage: '<html>old</html>', fanInfo: { hash: 'f1' } }), null)
  const same = compareIndex(A + sourceMarkLines({ dropPage: '<html>old</html>', fanInfo: { hash: 'f1' } }), before)
  assert.equal(same.changed, false)
  const after = compareIndex(A + sourceMarkLines({ dropPage: '<html>new Tau section</html>', fanInfo: { hash: 'f2' } }), before)
  assert.deepEqual(after.changedFiles, ['fan-drop-list', 'official-drop-page'])
})

test('a source that cannot be reached is left out, not marked as changed', async () => {
  const { sourceMarkLines } = await import('../../scripts/updater/watcher.mjs')
  assert.equal(sourceMarkLines({ dropPage: null, fanInfo: null }), '')
})

test('a new fan items release is watched too', async () => {
  const { sourceMarkLines } = await import('../../scripts/updater/watcher.mjs')
  const before = compareIndex(A + sourceMarkLines({ fanItemsRelease: 'v1.1276.61' }), null)
  const after = compareIndex(A + sourceMarkLines({ fanItemsRelease: 'v1.1276.62' }), before)
  assert.deepEqual(after.changedFiles, ['fan-items-list'])
})

test('stage 4: export-plus, browse.wf and Varzia are watched, each under its own name', async () => {
  const { sourceMarkLines } = await import('../../scripts/updater/watcher.mjs')
  const marks = { exportPlusCommit: 'abc1', browseWf: 'arbys v1', varziaStock: '[{"ItemType":"/A"}]' }
  const before = compareIndex(A + sourceMarkLines(marks), null)
  assert.ok(['export-plus', 'browse-wf', 'varzia-stock'].every((n) => n in before.files))
  const after = compareIndex(A + sourceMarkLines({ ...marks, browseWf: 'arbys v2' }), before)
  assert.deepEqual(after.changedFiles, ['browse-wf'])
})

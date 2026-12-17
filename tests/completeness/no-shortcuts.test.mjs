import nodeTest from 'node:test'
import { appendFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { makeHarness, loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'
import { checkMatrixItem, discoverSubjects } from '../../scripts/item-completeness.mjs'
import { goldenHarness, frame } from './fixtures.mjs'

const evidence = new URL('./task270-evidence.jsonl', import.meta.url)
writeFileSync(evidence, '')
function test(name, run) {
  return nodeTest(name, async () => {
    try { await run(); appendFileSync(evidence, JSON.stringify({ name, pass: true }) + '\n') }
    catch (error) { appendFileSync(evidence, JSON.stringify({ name, pass: false, error: error.message, stack: error.stack }) + '\n'); throw error }
  })
}

test('an item without a way-to-get fails with a clear reason', async () => {
  const result = await checkMatrixItem({ harness: makeHarness({}), subject: { uniqueName: '/Lotus/Test/NoKnownAcquisition', name: 'No known acquisition', category: 'resources' }, syntheticOwned: false })
  assert.equal(result.acquisition.pass, false)
  assert.equal(result.acquisition.honestEmpty, true)
  assert.equal(result.status, 'FAIL')
  assert.match(result.acquisition.reason, /no way-to-get line/)
})

test('a truly empty acquisition answer fails even when a relic is vaulted', async () => {
  const uniqueName = '/Lotus/Types/Game/Projections/TestEmptyRelic'
  const harness = makeHarness({ ExportRelics: { [uniqueName]: { era: 'Lith', category: 'Test', vaulted: true } } })
  const result = await checkMatrixItem({ harness, subject: { uniqueName, category: 'relics' }, syntheticOwned: false })
  assert.equal(result.acquisition.result.sources.length, 0)
  assert.equal(result.acquisition.pass, false)
  assert.equal(result.acquisition.honestEmpty, true)
  assert.equal(result.status, 'FAIL')
  assert.match(result.acquisition.reason, /no way-to-get line/)
})

test('the app hide-list reader skips hidden items, including StoreItems aliases', async () => {
  const { baseAppearanceSet, BASE_APPEARANCE_ITEMS } = await import('../../src/lib/cosmeticType.js')
  const uniqueName = [...baseAppearanceSet({})].find(key => !BASE_APPEARANCE_ITEMS.has(key))
  assert.ok(uniqueName, 'the existing reader includes the app hide list')
  for (const key of [uniqueName, uniqueName.replace('/Lotus/', '/Lotus/StoreItems/')]) {
    const harness = makeHarness({ ExportCustoms: { [key]: { name: 'Hidden' } } })
    const result = await checkMatrixItem({ harness, subject: { uniqueName: key, category: 'cosmetics' }, syntheticOwned: false })
    assert.equal(result.status, 'SKIP')
    assert.equal(discoverSubjects(harness).some(item => item.uniqueName === key), false)
  }
})

test('regions distinguish unused card details from a real name failure', async () => {
  const uniqueName = 'SolNodeTest'
  const harness = makeHarness({ ExportRegions: { [uniqueName]: { name: 'Test Node', systemName: 'Test Planet' } } })
  const result = await checkMatrixItem({ harness, subject: { uniqueName, category: 'regions' }, syntheticOwned: false })
  assert.equal(result.checks.U3_image, 'not applicable')
  assert.equal(result.checks.U6_description, 'not applicable')
  assert.equal(result.checks.recipe, 'not applicable')
  assert.equal(result.checks.U5_acquisition, 'not applicable')
  assert.equal(result.pass, true)
  const missing = await checkMatrixItem({ harness, subject: { uniqueName: 'Missing', category: 'regions' }, syntheticOwned: false })
  assert.equal(missing.pass, false)
})

test('keys require a way-to-get and recipes require a real Foundry entry', async () => {
  const uniqueName = '/Lotus/Types/Keys/TestMissingKey'
  const harness = makeHarness({ ExportKeys: { [uniqueName]: { name: 'Test Key' } } })
  const key = await checkMatrixItem({ harness, subject: { uniqueName, category: 'keys' }, syntheticOwned: false })
  assert.equal(key.checks.U5_acquisition, false)
  assert.equal(key.status, 'FAIL')
  const recipe = await checkMatrixItem({ harness: goldenHarness(), subject: { uniqueName: '/MissingRecipe', category: 'recipes' }, syntheticOwned: false })
  assert.equal(recipe.checks.U1_catalog, false)
  assert.equal(recipe.checks.recipe, false)
  assert.equal(recipe.checks.U6_description, 'not applicable')
})

test('cosmetic descriptions are explicitly not applicable', async () => {
  const result = await checkMatrixItem({ harness: makeHarness({}), subject: { uniqueName: '/TestCosmetic', category: 'cosmetics' }, syntheticOwned: false })
  assert.equal(result.checks.U6_description, 'not applicable')
})

test('real saved data produces per-category failure counts without fixed totals', async () => {
  const harness = await loadRealHarness({ dataDir: process.env.PREVIEW_DATA_DIR, locale: 'en' })
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
  const counts = {}
  for (const subject of discoverSubjects(harness)) {
    const result = await checkMatrixItem({ harness, subject, parsed, syntheticOwned: false })
    const row = counts[result.category] ||= { total: 0, PASS: 0, FAIL: 0, CANNOT: 0, SKIP: 0, missingAcquisition: 0 }
    assert.ok(['PASS', 'FAIL', 'CANNOT', 'SKIP'].includes(result.status))
    row.total++
    row[result.status]++
    if (result.acquisition.honestEmpty) {
      assert.equal(result.acquisition.pass, false)
      row.missingAcquisition++
    }
  }
  for (const row of Object.values(counts)) {
    assert.equal(row.total, row.PASS + row.FAIL + row.CANNOT + row.SKIP)
    assert.ok(Number.isInteger(row.FAIL) && row.FAIL >= 0)
  }
  console.log('REAL_COMPLETENESS_COUNTS ' + JSON.stringify(counts))
  appendFileSync(evidence, JSON.stringify({ counts }) + '\n')
})

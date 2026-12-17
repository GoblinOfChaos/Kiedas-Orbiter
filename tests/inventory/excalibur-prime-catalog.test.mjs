import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_DATA_DIR, loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'

const EXCALIBUR_PRIME = '/Lotus/Powersuits/Excalibur/ExcaliburPrime'
// Exact fields from the saved official export/de/ExportWarframes_en.json.
const exportsFixture = {
  ExportWarframes: {
    ExportWarframes: [{
      uniqueName: EXCALIBUR_PRIME,
      name: 'Excalibur Prime',
      productCategory: 'Suits',
      codexSecret: true,
    }],
  },
}

function primeEntries(items) {
  return items.filter((item) => item.unique_name === EXCALIBUR_PRIME)
}

test('unowned Excalibur Prime remains in the Warframe and full Inventory lists', async () => {
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const parsed = parseInventory({}, exportsFixture, {}, 'en', null)
  for (const list of [parsed.warframes, parsed.all]) {
    const entries = primeEntries(list)
    assert.equal(entries.length, 1, 'the catalog must retain unowned Excalibur Prime')
    assert.equal(entries[0].name, 'Excalibur Prime')
    assert.equal(entries[0].owned, false)
    assert.equal(entries[0].quantity, 0)
  }
})

test('owned Excalibur Prime retains its possession details', async () => {
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const suits = [
    { ItemType: EXCALIBUR_PRIME, ItemId: { $oid: 'first' }, Polarized: 1 },
  ]
  const parsed = parseInventory({ Suits: suits }, exportsFixture, {}, 'en', null)
  for (const list of [parsed.warframes, parsed.all]) {
    const entries = primeEntries(list)
    assert.equal(entries.length, 1, 'an owned copy must not gain an unowned placeholder')
    assert.deepEqual(entries.map((item) => item.ItemId), suits.map((item) => item.ItemId))
    assert.deepEqual(entries.map((item) => item.formas), [1])
    assert.ok(entries.every((item) => item.owned && item.quantity === 1))
  }
})

test('saved official exports and real inventory retain Excalibur Prime with truthful ownership', async () => {
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
  const official = JSON.parse(fs.readFileSync(path.join(dataDir, 'export/de/ExportWarframes_en.json'), 'utf8'))
    .ExportWarframes.find((entry) => entry.uniqueName === EXCALIBUR_PRIME)
  assert.ok(official, 'the official saved export must confirm the identity')
  assert.equal(official.name, exportsFixture.ExportWarframes.ExportWarframes[0].name)
  assert.equal(official.productCategory, 'Suits')
  assert.equal(official.codexSecret, true)

  const { exportsBundle, dict } = await loadRealHarness({ dataDir, locale: 'en' })
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
  const owned = (raw.Suits ?? []).filter((item) => item.ItemType?.replace('/StoreItems/', '/') === EXCALIBUR_PRIME)
  const parsed = parseInventory(raw, exportsBundle, dict, 'en', null)
  for (const list of [parsed.warframes, parsed.all]) {
    const entries = primeEntries(list)
    assert.equal(entries.length, Math.max(1, owned.length))
    assert.ok(entries.every((item) => item.name === official.name && item.owned === (owned.length > 0)))
    assert.ok(entries.every((item) => item.image), 'saved game data must supply its image')
    if (!owned.length) assert.ok(entries.every((item) => item.quantity === 0))
  }
})

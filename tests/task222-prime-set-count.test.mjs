import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const { exportsBundle: exportData, dict } = await loadRealHarness({ locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')

test('owning several copies of a main blueprint never makes owned exceed total in a Prime set', () => {
  const raw = JSON.parse(fs.readFileSync(DEFAULT_DATA_DIR + '/user/inventory.json', 'utf8'))
  const base = parseInventory(raw, exportData, dict, 'en', null)
  const sets = Object.values(base.primeSets || {})
  assert.ok(sets.length > 50, 'expected many Prime sets')
  // Give every main blueprint of every set a count of 5.
  const fake = JSON.parse(JSON.stringify(raw))
  fake.Recipes = fake.Recipes || []
  for (const set of sets) {
    const bp = set.parts.find((p) => p.isBlueprint)
    if (!bp) continue
    const hit = fake.Recipes.find((r) => r.ItemType === bp.unique_name)
    if (hit) hit.ItemCount = 5
    else fake.Recipes.push({ ItemType: bp.unique_name, ItemCount: 5 })
  }
  const parsed = parseInventory(fake, exportData, dict, 'en', null)
  for (const set of Object.values(parsed.primeSets)) {
    assert.ok(set.ownedCount <= set.totalCount, set.name + ': ' + set.ownedCount + ' of ' + set.totalCount)
  }
})

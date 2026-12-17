import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'
import { buildFarmingTargetsScreenModel } from '../../src/lib/farmingTargets/screenModel.js'

test('Farming Targets uses the saved built count for each component', async () => {
  const { exportsBundle, dict } = await loadRealHarness({ locale: 'en' })
  const raw = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
  const inventory = parseInventory(raw, exportsBundle, dict, 'en', null)
  const norm = value => String(value).replace('/StoreItems/', '/')
  const built = new Map()
  for (const item of raw.MiscItems ?? []) {
    if (!item.ItemType) continue
    const key = norm(item.ItemType)
    built.set(key, (built.get(key) ?? 0) + (item.ItemCount ?? 1))
  }
  const parts = new Map()
  for (const recipe of inventory.craftable ?? []) {
    for (const ingredient of recipe.ingredients ?? []) {
      if (ingredient.isComponent && ingredient.itemType) parts.set(norm(ingredient.itemType), ingredient.name)
    }
  }
  assert.ok(parts.size > 0, 'No component parts found')
  const targets = [...parts].map(([itemType, name]) => ({ id: itemType, itemType, name, countOwned: true }))
  // Keep each component as a direct target so the screen returns its owned count.
  const model = buildFarmingTargetsScreenModel({ targets, inventoryData: { ...inventory, craftable: [] }, exportData: {}, dropIndex: {} })
  const rows = new Map(model.ledger.map(row => [row.itemType, row]))
  for (const [key, name] of parts) {
    assert.ok(rows.has(key), `Missing Farming Targets row for ${name} (${key})`)
    assert.equal(rows.get(key).owned, built.get(key) ?? 0, `${name} (${key})`)
  }
  let namedChecked = 0
  for (const pattern of [/^Citrine Prime Chassis$/i, /^Citrine Prime Systems$/i, /^Garuda Prime Systems$/i, /^Limbo Prime Systems$/i, /^Loki Prime (Chassis|Systems|Neuroptics)$/i]) {
    for (const [key, name] of parts) {
      if (pattern.test(name) && (built.get(key) ?? 0) > 0) {
        assert.equal(rows.get(key).owned, built.get(key), `Named built part: ${name}`)
        namedChecked += 1
      }
    }
  }
  assert.ok(namedChecked >= 4, `expected the audit's built Prime parts, checked ${namedChecked}`)
})

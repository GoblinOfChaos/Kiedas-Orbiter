// TASK-138: built component parts in the Foundry recipe list must show the
// number of BUILT copies in the saved inventory, not 1 when only the
// blueprint is held (Farming Targets already matches the save, so equal-to-save means Foundry equals Farming).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'

test('component ingredient have counts match the built counts in the save', async () => {
  const { exportsBundle, dict } = await loadRealHarness({ locale: 'en' })
  const raw = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
  const inv = parseInventory(raw, exportsBundle, dict, 'en', null)
  const norm = s => String(s).replace('/StoreItems/', '/')

  // Number of built copies per component, as recorded in the save's MiscItems.
  const builtCounts = new Map()
  for (const item of raw.MiscItems ?? []) {
    if (!item.ItemType) continue
    const key = norm(item.ItemType)
    builtCounts.set(key, (builtCounts.get(key) ?? 0) + (item.ItemCount ?? 1))
  }

  // Highest have shown for each component ingredient across the Foundry list.
  // Repeated recipe rows allocate the same pool, so the first (unallocated)
  // row is the one that must equal the built count.
  const maxHave = new Map()
  let ingredientRows = 0
  for (const recipe of inv.craftable ?? []) {
    for (const ing of recipe.ingredients ?? []) {
      if (!ing.isComponent) continue
      ingredientRows++
      const key = norm(ing.itemType)
      const current = maxHave.get(key)
      if (current === undefined || ing.have > current) maxHave.set(key, ing.have)
    }
  }
  assert.ok(ingredientRows > 0, 'no component ingredients found in craftable')

  const mismatches = []
  for (const [key, have] of maxHave) {
    const expected = builtCounts.get(key) ?? 0
    if (have !== expected) mismatches.push(`${key}: recipe list ${have}, save built ${expected}`)
  }
  assert.equal(mismatches.length, 0, `mismatch count ${mismatches.length}, first 5: ${mismatches.slice(0, 5).join('; ')}`)
})

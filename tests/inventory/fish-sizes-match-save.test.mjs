import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'

// TASK-142: every fish size in the save (…FishBItemLarge / …FishBItemMedium /
// …FishBItem) must be its own row with its own count, labelled (Large) /
// (Medium) / (Small). DE gives Small no size word in the unique name.
const FISH_LEAF = /Fish[A-Z]?Item(?:Large|Medium)?$/i
const norm = (s) => String(s).replace('/StoreItems/', '/')
const sizeOfLeaf = (leaf) => /ItemLarge$/i.test(leaf) ? 'Large' : /ItemMedium$/i.test(leaf) ? 'Medium' : 'Small'

async function loadSaveAndApp() {
  const { exportsBundle, dict } = await loadRealHarness({ locale: 'en' })
  const raw = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
  const inv = parseInventory(raw, exportsBundle, dict, 'en', null)
  return { exportsBundle, raw, inv }
}

test('every fish size entry in the save is its own app row with the saved count', async () => {
  const { raw, inv } = await loadSaveAndApp()
  const saveByType = new Map()
  for (const entry of raw.MiscItems ?? []) {
    const type = entry.ItemType || ''
    if (!FISH_LEAF.test(type.split('/').pop() || '')) continue
    saveByType.set(type, (saveByType.get(type) ?? 0) + (entry.ItemCount ?? 1))
  }
  assert.ok(saveByType.size > 0, 'no fish size entries found in the save MiscItems')
  const rows = new Map(inv.all.map((item) => [norm(item.unique_name), item]))
  const problems = []
  let checked = 0
  for (const [type, expected] of saveByType) {
    const row = rows.get(norm(type))
    if (!row) {
      problems.push(`${type}: missing from the app (save ${expected})`)
      continue
    }
    checked++
    const actual = Number(row.quantity ?? (row.owned ? 1 : 0)) || 0
    if (actual !== expected) problems.push(`${row.name} (${type}): app ${actual}, save ${expected}`)
  }
  assert.ok(checked > 0, 'no fish rows were compared')
  assert.equal(problems.length, 0, `first 5: ${problems.slice(0, 5).join('; ')}`)
})

test('Goopolla shows three rows named by size, each with its own saved count', async () => {
  const { exportsBundle, raw, inv } = await loadSaveAndApp()
  const goopTypes = new Map()
  for (const table of Object.values(exportsBundle)) {
    if (!table || typeof table !== 'object') continue
    const entries = Array.isArray(table) ? table : Object.values(table)
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue
      const uniqueName = entry.uniqueName || ''
      const leaf = uniqueName.split('/').pop() || ''
      if (!FISH_LEAF.test(leaf)) continue
      if (/goopolla/i.test(String(entry.name ?? ''))) goopTypes.set(uniqueName, sizeOfLeaf(leaf))
    }
  }
  assert.equal(goopTypes.size, 3, `expected 3 Goopolla size types in exports, got ${goopTypes.size}: first 3 ${[...goopTypes.keys()].slice(0, 3).join(', ')}`)
  const saveCounts = new Map()
  for (const entry of raw.MiscItems ?? []) {
    if (goopTypes.has(entry.ItemType)) saveCounts.set(entry.ItemType, (saveCounts.get(entry.ItemType) ?? 0) + (entry.ItemCount ?? 1))
  }
  assert.ok(saveCounts.size > 0, 'Goopolla types from exports not found in the save MiscItems')
  const byName = new Map(inv.all.map((item) => [item.name, item]))
  for (const [type, size] of goopTypes) {
    const row = byName.get(`Goopolla (${size})`)
    const expected = saveCounts.get(type) ?? 0
    assert.ok(row, `no app row named "Goopolla (${size})" (save type ${type} has ${expected})`)
    assert.equal(Number(row?.quantity ?? 0), expected, `Goopolla (${size}) count differs from the save`)
  }
})

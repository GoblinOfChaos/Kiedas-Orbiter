import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory, reconcileInventoryBuckets } from '../../src/lib/inventoryParser.js'

test('stackable counts match the saved inventory', async () => {
  const { exportsBundle, dict } = await loadRealHarness({ locale: 'en' })
  const raw = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
  const inv = parseInventory(raw, exportsBundle, dict, 'en', null)
  const norm = s => String(s).replace('/StoreItems/', '/')
  const counts = new Map()
  const builtCounts = new Map()
  for (const item of raw.MiscItems ?? []) {
    if (item.ItemType) builtCounts.set(norm(item.ItemType), (builtCounts.get(norm(item.ItemType)) ?? 0) + (item.ItemCount ?? 1))
  }
  for (const key of ['MiscItems', 'Consumables', 'FusionTreasures', 'ShipDecorations', 'CrewShipRawSalvage', 'Recipes']) {
    for (const item of raw[key] ?? []) {
      if (item.ItemType) counts.set(norm(item.ItemType), (counts.get(norm(item.ItemType)) ?? 0) + (item.ItemCount ?? 1))
    }
  }
  const categories = new Set(['resources', 'components', 'parts', 'prime_parts', 'consumables', 'fusionTreasures'])
  const fish = /Goopolla|Charc Eel|Mawfish|Tralok|Khut-Khut|Yogwun/i // TASK-142
  const exceptions = /MuseumDogTag/i // later task
  const mismatches = []
  let checked = 0
  for (const item of inv.all) {
    const type = norm(item.unique_name)
    const primeComponent = item.category === 'prime_parts' && type.includes('Component')
    if (!categories.has(item.category) || (!primeComponent && !counts.has(type))) continue
    if (fish.test(item.name) || exceptions.test(item.name) || exceptions.test(type)) continue
    checked++
    const actual = Number(item.quantity ?? (item.owned ? 1 : 0)) || 0
    const expected = primeComponent ? (builtCounts.get(type) ?? 0) : counts.get(type)
    if (actual !== expected) mismatches.push(`${item.name}: app ${actual}, save ${expected}`)
  }
  assert.ok(checked > 0, 'No saved stackable items were compared')
  assert.equal(mismatches.length, 0, `First 5 mismatches: ${mismatches.slice(0, 5).join('; ')}`)
})

test('separate entries for the same item still add together', () => {
  const buckets = { resources: [
    { unique_name: '/Lotus/Test/Item', category: 'resources', quantity: 2 },
    { unique_name: '/Lotus/Test/Item', category: 'resources', quantity: 3 },
  ] }
  reconcileInventoryBuckets(buckets)
  assert.equal(buckets.resources[0].quantity, 5)
})

test('every Ayatan Sculpture in FusionTreasures matches the saved sum', async () => {
  const { exportsBundle, dict } = await loadRealHarness({ locale: 'en' })
  const raw = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
  const inv = parseInventory(raw, exportsBundle, dict, 'en', null)
  const expectedByType = new Map()
  for (const ft of raw.FusionTreasures ?? []) {
    if (!ft?.ItemType) continue
    expectedByType.set(ft.ItemType, (expectedByType.get(ft.ItemType) ?? 0) + (ft.ItemCount ?? 1))
  }
  assert.ok(expectedByType.size > 0, 'Expected FusionTreasures in real save')
  const byUniqueName = new Map(inv.all.map(item => [item.unique_name, item]))
  const mismatches = []
  for (const [itemType, expected] of expectedByType) {
    const entry = byUniqueName.get(itemType)
    if (!entry) {
      mismatches.push(`${itemType}: missing from inv.all (save ${expected})`)
      continue
    }
    const actual = Number(entry.quantity ?? 0)
    if (actual !== expected || entry.owned !== (expected > 0)) {
      mismatches.push(`${entry.name} (${itemType}): app ${actual} (owned=${entry.owned}), save ${expected}`)
    }
  }
  assert.equal(mismatches.length, 0, `First 5 mismatches: ${mismatches.slice(0, 5).join('; ')}`)
})

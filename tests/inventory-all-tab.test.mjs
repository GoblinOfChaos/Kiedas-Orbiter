import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const harness = await loadRealHarness({ dataDir, locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const parsed = parseInventory(JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8')), harness.exportsBundle, harness.dict, 'en', null)
const modulePath = new URL('../src/lib/inventoryAllTab.js', import.meta.url)
const buildInventoryAllTab = fs.existsSync(modulePath)
  ? (await import(modulePath)).buildInventoryAllTab
  : (data) => (data.all ?? []).filter((item) => item.category !== 'rivens' && item.category !== 'Arcanes')
const canonical = (name) => name?.replaceAll('/StoreItems/', '/')
const lists = ['warframes', 'weapons', 'companions', 'companion_weapons', 'archweapons', 'vehicles', 'amps', 'arcanes_catalog', 'peely_pix', 'consumables_catalog', 'landing_craft_catalog', 'railjack', 'resources', 'prime_parts', 'parts']

test('All contains each item from the other inventory lists once', () => {
  const all = buildInventoryAllTab(parsed)
  const names = new Set(all.map((item) => canonical(item.unique_name)))
  const problems = []
  for (const list of lists) {
    const missing = (parsed[list] ?? []).filter((item) => !names.has(canonical(item.unique_name)))
    if (missing.length) problems.push(`${list}: ${missing.length}, first 5: ${JSON.stringify(missing.slice(0, 5).map((item) => item.unique_name))}`)
  }
  assert.equal(problems.length, 0, problems.join('; '))
  assert.equal(all.length, names.size, 'All must not contain duplicate items')
})

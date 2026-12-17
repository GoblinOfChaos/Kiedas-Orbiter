import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

// TASK-159: recipes whose RESULT is a resource (e.g. Purified Heciphron,
// /Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem, built from 10x
// Heciphron for 1,000 Credits in 1 minute, 10 made per build, blueprint from
// Otak for 2,000 standing at rank 1 Stranger with the Entrati) were missing
// from the Foundry, and their ingredient (Heciphron) landed in
// src-tauri/data/assets/data/unmapped-components.json as "not tied to a
// recipe". DE data is authoritative: ExportRecipes has the recipe; the wiki
// (tests use it only for what DE lacks) confirms the blueprint source.
const RESULT = '/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem'
const INGREDIENT = '/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemAItem'

const harness = await loadRealHarness({ locale: 'en' })
const { buildAllAcquisitionIndexes } = await import('../src/lib/acquisitionInfo.js')
const { parseInventory } = await import('../src/lib/inventoryParser.js')

const indexes = buildAllAcquisitionIndexes(harness.exportsBundle)
const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const parsed = parseInventory(raw, harness.exportsBundle, harness.dict, 'en', null)

test('DE ExportRecipes has the Purified Heciphron recipe and the recipe index keeps it', () => {
  const recipe = indexes.recipeResultIndex?.get(RESULT)
  assert.ok(recipe, 'recipeResultIndex has no entry for the cut-gem resultType')
  assert.equal(recipe.buildCost, 1000)
  assert.equal(recipe.buildTime, 60)
  assert.equal(recipe.ingredients.length, 1)
  assert.equal(recipe.ingredients[0].itemType, INGREDIENT)
  assert.equal(recipe.ingredients[0].count, 10)
})

test('Foundry craftable carries the Purified Heciphron recipe row', () => {
  const rows = (parsed.craftable || []).filter((r) => r.resultType === RESULT)
  assert.ok(rows.length > 0, 'no craftable row for Purified Heciphron')
  const row = rows[0]
  assert.equal(row.buildPrice, 1000)
  assert.equal(row.buildTime, 60)
  assert.equal(row.outputQty, 10)
  assert.equal(row.ingredients.length, 1)
  assert.equal(row.ingredients[0].itemType, INGREDIENT)
  assert.equal(row.ingredients[0].need, 10)
})

test('Heciphron (the ingredient) is tied to the Purified Heciphron recipe', () => {
  const items = (parsed.all || []).filter((i) => i.unique_name === INGREDIENT)
  assert.ok(items.length > 0, 'Heciphron not in the parsed all list')
  const details = items[0].crafting_details || []
  const tied = details.find((d) => /Purified Heciphron/i.test(d.name || ''))
  assert.ok(tied, 'crafting_details: ' + JSON.stringify(details.slice(0, 5)))
})

test('the Purified Heciphron item is reachable in a Foundry catalog bucket', () => {
  // The Foundry screen only iterates the catalog buckets (ALL_KEYS), never
  // `resources`; the recipe itself is attached at render time from the
  // `craftable` rows via the screen's recipeByResult lookup.
  const buckets = ['foundry_misc_catalog', 'foundry_gear_catalog', 'foundry_appearance_catalog', 'foundry_landing_craft_catalog', 'foundry_primary_catalog']
  const found = []
  for (const key of buckets) {
    if ((parsed[key] || []).some((i) => i.unique_name === RESULT)) found.push(key)
  }
  assert.ok(found.length > 0, 'first 5 buckets searched: ' + JSON.stringify(buckets.slice(0, 5)))
})

test('every unmapped ingredient that DE has a recipe for is reachable in the Foundry', () => {
  const unmapped = JSON.parse(fs.readFileSync(
    path.join(harness.repo, 'src-tauri/data/assets/data/unmapped-components.json'), 'utf8'))
  // The full set of buckets the Foundry screen iterates (ALL_KEYS): equipment
  // buckets for weapon/warframe results, the split catalogs, and the
  // Miscellaneous catalog for resource results.
  const buckets = ['warframes', 'primary', 'secondary', 'melee', 'kitguns', 'zaws', 'amps', 'components', 'companions', 'companion_weapons', 'sentinels', 'moas', 'hounds', 'beasts', 'robotics', 'archwings', 'archweapons', 'necramechs', 'kdrives', 'foundry_primary_catalog', 'consumables_catalog', 'foundry_gear_catalog', 'landing_craft_catalog', 'foundry_landing_craft_catalog', 'appearance_catalog', 'foundry_appearance_catalog', 'foundry_misc_catalog']
  let withRecipe = 0
  const missing = []
  const craftableByResult = new Set((parsed.craftable || []).map((r) => r.resultType))
  for (const entry of unmapped) {
    const recipe = indexes.recipeResultIndex?.get(entry.uniqueName)
    if (!recipe || !Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) continue
    withRecipe += 1
    if (!craftableByResult.has(entry.uniqueName)) { missing.push({ name: entry.name, reason: 'no craftable recipe row' }); continue }
    const inBucket = buckets.some((key) => (parsed[key] || []).some((i) => i.unique_name === entry.uniqueName))
    if (!inBucket) missing.push({ name: entry.name, reason: 'not in any Foundry catalog bucket' })
  }
  assert.equal(missing.length, 0, `first 5 unmapped with DE recipes still unreachable (of ${withRecipe}): ` + JSON.stringify(missing.slice(0, 5)))
})

// Every recipe DE shows in the game's Foundry must be reachable in one of the app's Foundry tabs, whether or not the
// player owns its blueprint (TASK-159: owned non-equipment blueprints used to vanish). Saved data, read only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const read = (file) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'))
// Left out on purpose (Foundry Misc tab work, TASK-126): Railjack hull parts, the developer test Forma, vendor-bought Pax arcanes.
const LEFT_OUT_ON_PURPOSE = new Set([
  'RailjackHoodBraceFeatureItemBlueprint', 'RailjackHoodFeatureItemBlueprint', 'RailjackHullFeatureItemBlueprint',
  'RailjackNacelleLeftFeatureItemBlueprint', 'RailjackNacelleRightFeatureItemBlueprint', 'RailjackTailFeatureItemBlueprint',
  'FormaOmegaBlueprint', 'BulletToBatteryBlueprint', 'EnergyEfficiencyOnHeadshotBlueprint', 'EyeInTheSkyBlueprint',
])
const TAB_KEYS = [
  'warframes', 'primary', 'secondary', 'melee', 'kitguns', 'zaws', 'amps', 'components', 'companions', 'companion_weapons',
  'sentinels', 'moas', 'hounds', 'beasts', 'robotics', 'archwings', 'archweapons', 'necramechs', 'kdrives',
  'foundry_primary_catalog', 'foundry_warframe_catalog', 'foundry_secondary_catalog', 'foundry_melee_catalog',
  'foundry_modular_catalog', 'foundry_arch_catalog', 'consumables_catalog', 'foundry_gear_catalog', 'landing_craft_catalog',
  'foundry_landing_craft_catalog', 'appearance_catalog', 'foundry_appearance_catalog', 'foundry_misc_catalog',
]

test('every visible DE recipe is in a Foundry tab (owned blueprint or not)', async () => {
  const recipes = read('export/ExportRecipes.json')
  const harness = await loadRealHarness({ dataDir, locale: 'en' })
  const parsed = parseInventory(read('user/inventory.json'), harness.exportsBundle, harness.dict, 'en', null)
  const inTabs = new Set()
  for (const key of TAB_KEYS) for (const item of parsed[key] || []) if (item?.unique_name) inTabs.add(item.unique_name)
  const missing = []
  for (const [blueprint, recipe] of Object.entries(recipes)) {
    if (!recipe?.resultType || recipe.hidden === true) continue
    if (inTabs.has(recipe.resultType) || inTabs.has(blueprint)) continue
    if (LEFT_OUT_ON_PURPOSE.has(blueprint.split('/').pop())) continue
    missing.push(blueprint)
  }
  assert.equal(missing.length, 0, missing.length + ' recipes in no Foundry tab; first 5: ' + JSON.stringify(missing.slice(0, 5)))
})

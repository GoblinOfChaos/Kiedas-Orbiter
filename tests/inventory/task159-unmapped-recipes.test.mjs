import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const read = (file) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'))

test('TASK-159 diagnostic: unmapped-components vs ExportRecipes and Foundry', async (t) => {
  const unmapped = JSON.parse(fs.readFileSync(new URL('../../src-tauri/data/assets/data/unmapped-components.json', import.meta.url), 'utf8'))
  const exportRecipesRaw = read('export/ExportRecipes.json')
  const recipesList = Array.isArray(exportRecipesRaw)
    ? exportRecipesRaw
    : Object.entries(exportRecipesRaw).map(([k, v]) => ({ ...v, uniqueName: v.uniqueName || k }))

  const byResultType = new Map()
  for (const r of recipesList) {
    if (!r?.resultType) continue
    if (!byResultType.has(r.resultType)) byResultType.set(r.resultType, [])
    byResultType.get(r.resultType).push(r)
  }

  const withRecipe = []
  const withoutRecipe = []
  for (const entry of unmapped) {
    const recs = byResultType.get(entry.uniqueName)
    if (recs && recs.length > 0) {
      withRecipe.push({ entry, recipes: recs })
    } else {
      withoutRecipe.push(entry)
    }
  }

  t.diagnostic(`unmapped total: ${unmapped.length}`)
  t.diagnostic(`with DE recipe by resultType: ${withRecipe.length}`)
  t.diagnostic(`without DE recipe by resultType: ${withoutRecipe.length}`)
  t.diagnostic(`first 10 withRecipe: ${JSON.stringify(withRecipe.slice(0, 10).map((x) => ({ name: x.entry.name, uniqueName: x.entry.uniqueName, bp: x.recipes.map((r) => ({ bp: r.uniqueName, hidden: r.hidden })) })))}`)
  t.diagnostic(`all withRecipe names: ${JSON.stringify(withRecipe.map((x) => x.entry.name))}`)

  const harness = await loadRealHarness({ dataDir, locale: 'en' })
  const liveInventory = read('user/inventory.json')
  const parsed = parseInventory(liveInventory, harness.exportsBundle, harness.dict, 'en', null)

  const craftableByResult = new Map()
  for (const r of parsed.craftable || []) {
    if (!craftableByResult.has(r.resultType)) craftableByResult.set(r.resultType, [])
    craftableByResult.get(r.resultType).push(r)
  }

  const allFoundryCatalogResults = new Set()
  for (const key of [
    'warframes', 'primary', 'secondary', 'melee', 'kitguns', 'zaws', 'amps', 'components',
    'companions', 'companion_weapons', 'sentinels', 'moas', 'hounds', 'beasts', 'robotics',
    'archwings', 'archweapons', 'necramechs', 'kdrives',
    'foundry_primary_catalog', 'foundry_warframe_catalog', 'foundry_secondary_catalog', 'foundry_melee_catalog',
    'foundry_modular_catalog', 'foundry_arch_catalog', 'consumables_catalog', 'foundry_gear_catalog',
    'landing_craft_catalog', 'foundry_landing_craft_catalog',
    'appearance_catalog', 'foundry_appearance_catalog', 'foundry_misc_catalog',
  ]) {
    for (const item of parsed[key] || []) {
      if (item?.unique_name) allFoundryCatalogResults.add(item.unique_name)
    }
  }

  const missingFromCraftable = withRecipe.filter((x) => !craftableByResult.has(x.entry.uniqueName))
  const missingFromCatalog = withRecipe.filter((x) => !allFoundryCatalogResults.has(x.entry.uniqueName))
  t.diagnostic(`withRecipe missingFromCraftable: ${missingFromCraftable.length}`)
  t.diagnostic(`withRecipe missingFromCatalog (${missingFromCatalog.length}):`)
  for (const x of missingFromCatalog) {
    const rec = craftableByResult.get(x.entry.uniqueName)?.[0]
    const rawRec = x.recipes[0]
    t.diagnostic(`  - ${x.entry.name} | ${x.entry.uniqueName} | bp=${rawRec.uniqueName} | hidden=${!!rawRec.hidden} | bpCount=${rec?.bpCount} | foundryGroup=${rec?.foundryGroup}`)
  }

  // Group withoutRecipe (112) by prefix/category
  const withoutReasons = new Map()
  for (const x of withoutRecipe) {
    const u = x.uniqueName
    let reason = 'other'
    if (u.includes('/FishParts/') || u.includes('/Fish/')) reason = 'fish_part'
    else if (u.includes('/Gems/') && !u.includes('Cut')) reason = 'raw_gem'
    else if (u.includes('/WarframeRecipes/') && (u.endsWith('Component') || u.includes('Component'))) reason = 'warframe_component_name_collision_or_legacy'
    else if (u.includes('/ArchwingRecipes/')) reason = 'archwing_component'
    else if (u.includes('/Resources/') || u.includes('/MiscItems/')) reason = 'raw_resource_or_drop'
    else if (u.includes('/Mechs/')) reason = 'damaged_mech_part_or_drop'
    withoutReasons.set(reason, (withoutReasons.get(reason) || 0) + 1)
  }
  t.diagnostic(`withoutRecipe reasons: ${JSON.stringify(Object.fromEntries(withoutReasons))}`)

  const hec = craftableByResult.get('/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem')
  t.diagnostic(`Purified Heciphron in craftable: ${JSON.stringify(hec)}`)
  t.diagnostic(`Purified Heciphron in catalog: ${allFoundryCatalogResults.has('/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem')}`)

  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
  const { assembleAcquisitionDrawer } = await import('../../src/lib/acquisitionDrawerContract.js')
  const indexes = buildAllAcquisitionIndexes(harness.exportsBundle)
  const hecAcq = getAcquisitionInfo(
    '/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem',
    'Purified Heciphron',
    {},
    harness.exportsBundle.AcquisitionItems || {},
    indexes.recipeResultIndex,
    indexes.marketIndex,
    indexes.bundleIndex,
    indexes.syndicateIndex,
    indexes.wikiSigilIndex,
    indexes.wikiVendorIndex,
    indexes.wikiTennoGenIndex,
    indexes.wikiBaroIndex,
    indexes.exportVendorIndex,
    indexes.alwaysAvailableIndex,
    indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex,
    indexes.wikiResearchIndex,
    indexes.relicStateIndex,
    indexes.wikiResourceIndex,
    indexes.wikiPageAcquisitionIndex,
    indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex,
    indexes.exportComponentIndex,
  )
  const assembled = assembleAcquisitionDrawer({ uniqueName: '/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem', displayName: 'Purified Heciphron', info: hecAcq }, { info: hecAcq, exportData: harness.exportsBundle, t: (k) => k })
  t.diagnostic(`Purified Heciphron hecAcq.sources: ${JSON.stringify(hecAcq?.sources)}`)
  t.diagnostic(`Purified Heciphron hecAcq.recipe: ${JSON.stringify(hecAcq?.recipe)}`)
  t.diagnostic(`Purified Heciphron assembled.blueprint: ${JSON.stringify(assembled?.blueprint)}`)
  t.diagnostic(`Purified Heciphron assembled.buildCost: ${JSON.stringify(assembled?.buildCost)}`)

  // Fail intentionally on first diagnostic run if missingFromCatalog > 0 or Purified Heciphron missing
  assert.equal(missingFromCatalog.length, 0, `Expected all ${withRecipe.length} unmapped items with DE recipes to be in Foundry catalogs`)

  // Verify Purified Heciphron recipe details and blueprint source
  assert.ok(Array.isArray(hec) && hec.length > 0, 'Purified Heciphron in craftable')
  const hecRecipe = hec[0]
  assert.equal(hecRecipe.buildPrice, 1000)
  assert.equal(hecRecipe.buildTime, 60)
  assert.equal(hecRecipe.outputQty, 10)
  assert.equal(hecRecipe.ingredients.length, 1)
  assert.equal(hecRecipe.ingredients[0].itemType, '/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemAItem')
  assert.equal(hecRecipe.ingredients[0].need, 10)
  assert.ok((parsed.foundry_misc_catalog || []).some((i) => i.unique_name === '/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem'), 'Purified Heciphron in foundry_misc_catalog')

  const bpText = assembled?.blueprint?.rows?.map((r) => r.text).join(' ') || ''
  assert.match(bpText, /Otak/i)
  assert.match(bpText, /2,000 Standing/i)
  assert.match(bpText, /Stranger/i)
  assert.match(bpText, /Entrati/i)
  assert.equal(assembled?.buildCost, '1,000 Credits')
})

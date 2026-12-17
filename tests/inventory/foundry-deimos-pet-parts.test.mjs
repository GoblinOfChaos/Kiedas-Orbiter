import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, makeHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { compareText } from '../../src/lib/textCompare.js'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const read = (file) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'))
const petPart = /\/Infested(Critter|Predator)(Antigen|Mutagen)[A-D]Blueprint$/

// Run the Foundry's saved row selection and filters, without starting the app,
// translating JSX, or copying the selection rules into this test.
const source = fs.readFileSync(new URL('../../src/screens/Foundry.jsx', import.meta.url), 'utf8')
function section(start, end) {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  assert.ok(from >= 0 && to > from, `Foundry section: ${start}`)
  return source.slice(from, to)
}
const selectRows = new Function(
  'inventoryData', 'activeCat', 'images', 'resolveAnyImage', 'awardsMastery', 'compareText',
  'filters = {}',
  `const { EI, nameToImage, uniqueNameToName } = images;
   const useMemo = (compute) => compute();
   const { search = '', ownershipFilter = 'all', readyOnly = false, masteryFilter = 'all' } = filters;
   ${section('const CATEGORIES =', 'function ItemCard(')}
   ${section('  const recipeByResult = useMemo(', '  // Diagnostic (')}
   return filteredItems;`,
)

let harness, parseInventory, resolveAnyImage, awardsMastery, officialRecipes, liveInventory
test.before(async () => {
  harness = await loadRealHarness({ dataDir, locale: 'en' })
  ;({ parseInventory } = await import('../../src/lib/inventoryParser.js'))
  ;({ resolveAnyImage } = await import('../../src/lib/warframeUtils.js'))
  ;({ awardsMastery } = await import('../../src/lib/masteryState.js'))
  officialRecipes = read('export/de/ExportRecipes_en.json').ExportRecipes
    .filter((recipe) => petPart.test(recipe.uniqueName))
  liveInventory = read('user/inventory.json')
})

test('all 16 saved official pet-part recipes reach the current Foundry recipe list', () => {
  assert.equal(officialRecipes.length, 16)
  const localRecipes = read('export/ExportRecipes.json')
  assert.equal(Object.keys(localRecipes).filter((key) => petPart.test(key)).length, 16)
  for (const recipe of officialRecipes) {
    const local = harness.exportsBundle.ExportRecipes[recipe.uniqueName]
    assert.ok(local, recipe.uniqueName)
    assert.equal(local.resultType, recipe.resultType)
    assert.equal(local.buildTime, recipe.buildTime)
    assert.equal(local.buildPrice, recipe.buildPrice)
    assert.deepEqual(local.ingredients, recipe.ingredients)
  }
})

for (const emptyInventory of [false, true]) {
  test(`Foundry All and Modular include all 16 pet parts with ${emptyInventory ? 'no owned items' : 'the real saved inventory'}`, (t) => {
    const parsed = parseInventory(emptyInventory ? {} : liveInventory, harness.exportsBundle, harness.dict, 'en', null)
    const recipes = new Map(parsed.craftable.map((recipe) => [recipe.uniqueName, recipe]))
    for (const category of ['all', 'modular']) {
      const rows = selectRows(parsed, category, harness, resolveAnyImage, awardsMastery, compareText)
      for (const official of officialRecipes) {
        const recipe = recipes.get(official.uniqueName)
        assert.ok(recipe, `missing main Foundry recipe: ${official.uniqueName}`)
        const matches = rows.filter((row) => row.unique_name === official.resultType)
        assert.equal(matches.length, 1, `${category}: ${official.resultType}`)
        assert.equal(matches[0].recipe.uniqueName, official.uniqueName)
        assert.equal(matches[0].category, 'components')
        assert.deepEqual(recipe.ingredients.map((ingredient) => [ingredient.itemType, ingredient.need]),
          official.ingredients.map((ingredient) => [ingredient.ItemType, ingredient.ItemCount]))
        if (emptyInventory) {
          assert.equal(recipe.bpCount, 0)
          assert.equal(recipe.readyToCraft, false)
        }
      }
      t.diagnostic(`${category}: 16/16 pet parts selected exactly once`)
    }
    t.diagnostic(officialRecipes.map((official) => recipes.get(official.uniqueName).baseName).join(', '))
  })
}

test('saved export names and every exact-name search retain the 16 pet-part rows', async () => {
  // Unlike the original checks, use the saved dictionary without the English
  // overlay, and search the actual names produced from those files.
  const saved = await loadRealHarness({ dataDir })
  const parsed = parseInventory(liveInventory, saved.exportsBundle, saved.dict, 'en', null)
  for (const category of ['all', 'modular']) {
    const rows = selectRows(parsed, category, saved, resolveAnyImage, awardsMastery, compareText)
    for (const official of officialRecipes) {
      const row = rows.find((item) => item.unique_name === official.resultType)
      assert.ok(row, `${category}: ${official.resultType}`)
      assert.ok(row.name && !row.name.startsWith('/Lotus/'), `resolved name: ${official.resultType}`)
      const searched = selectRows(parsed, category, saved, resolveAnyImage, awardsMastery, compareText, { search: row.name })
      assert.ok(searched.some((item) => item.unique_name === official.resultType), `search: ${row.name}`)
    }
  }
})

test('the first export load includes all 16 pet parts before the extra catalog arrives', async () => {
  const { buildRuntimeExportBundle } = await import('../../src/lib/exportBundle.js')
  const exports = Object.fromEntries(fs.readdirSync(path.join(dataDir, 'export'))
    .filter((file) => file.endsWith('.json'))
    .map((file) => [file.replace(/\.json$/, ''), read(`export/${file}`)]))
  // MirroredMonitoringProvider first uses the saved exports alone, then loads
  // the extra catalog. The older tests only exercised the enhanced bundle.
  const initial = makeHarness(buildRuntimeExportBundle({ exports }))
  const parsed = parseInventory(liveInventory, initial.exportsBundle, initial.dict, 'en', null)
  for (const category of ['all', 'modular', 'companion']) {
    const rows = selectRows(parsed, category, initial, resolveAnyImage, awardsMastery, compareText)
    for (const official of officialRecipes) {
      const matches = rows.filter((row) => row.unique_name === official.resultType)
      assert.equal(matches.length, 1, `${category}: ${official.resultType}`)
      assert.equal(matches[0].recipe.uniqueName, official.uniqueName)
    }
  }
})

test('alternate Foundry views account for pet parts without silently losing their recipes', (t) => {
  const parsed = parseInventory(liveInventory, harness.exportsBundle, harness.dict, 'en', null)
  const select = (category, filters) => selectRows(parsed, category, harness, resolveAnyImage, awardsMastery, compareText, filters)
  const wanted = new Set(officialRecipes.map((recipe) => recipe.resultType))
  const parts = (rows) => rows.filter((row) => wanted.has(row.unique_name))
  const all = parts(select('all'))
  assert.equal(all.length, 16)
  // Check relationships, never a fixed count of the owner's saved possessions.
  const owned = parts(select('all', { ownershipFilter: 'owned' }))
  const unowned = parts(select('all', { ownershipFilter: 'unowned' }))
  assert.equal(new Set([...owned, ...unowned].map((row) => row.unique_name)).size, 16)
  assert.equal(owned.length + unowned.length, 16)
  const ready = parts(select('ready_to_build')).map((row) => row.unique_name).sort()
  assert.deepEqual(ready, parts(select('all', { readyOnly: true })).map((row) => row.unique_name).sort())
  for (const filter of ['mastered', 'unmastered']) {
    assert.equal(parts(select('all', { masteryFilter: filter })).length, 0)
  }
  const companionParts = parts(select('companion'))
  for (const row of companionParts) {
    assert.equal(row.recipe.uniqueName, officialRecipes.find((recipe) => recipe.resultType === row.unique_name).uniqueName)
  }
  t.diagnostic(`pet parts: All=${all.length}, Companions=${companionParts.length}, Owned=${owned.length}, Unowned=${unowned.length}, Ready=${ready.length}`)
  // craftable_extra (the old "More Recipes" list) is gone (TASK-126C): the
  // equivalent duplication check now runs against the five placement catalogs
  // the parser fills from the recipes the equipment catalog excludes.
  const placementCatalogs = [parsed.foundry_misc_catalog, parsed.foundry_appearance_catalog, parsed.foundry_gear_catalog, parsed.foundry_landing_craft_catalog, parsed.foundry_primary_catalog].filter(Boolean)
  const duplicated = placementCatalogs.flat().filter((item) => wanted.has(item.unique_name))
  assert.equal(duplicated.length, 0,
    `main recipe must not be duplicated in the placement catalogs (first 5: ${JSON.stringify(duplicated.slice(0, 5).map((item) => item.unique_name))})`)
})

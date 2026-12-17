import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { compareText } from '../../src/lib/textCompare.js'

// Proves the TASK-126C Foundry rules on the real saved inventory and the real
// game files: the old "More Recipes" list (tests/fixtures/foundry-misc-items.tsv, the 1,045 recipes the old tab held) is split between
// the new "Miscellaneous" tab, the existing Appearance/Gear/Landing Craft/
// Primary tabs, and a small leave-list (hidden recipes, DE's FormaOmega test
// blueprint, Railjack Dry Dock hull parts, vendor Pax arcanes).
const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const read = (file) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'))

const tsvRows = fs.readFileSync(new URL('../fixtures/foundry-misc-items.tsv', import.meta.url), 'utf8')
  .split('\n').filter((line) => line.trim())
  .slice(1)
  .map((line) => {
    const c = line.split('\t')
    return { group: c[0], name: c[1], recipePath: c[2], resultPath: c[3], productCategory: c[4] || '', parentName: c[5] || '', hidden: c[9] === 'true' }
  })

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

// Mirror of the placement rules documented on the task card, derived from the
// tsv columns only (ground truth checked by the owner's team).
const LEAVE_REASONS = (row) => {
  if (row.hidden) return 'hidden flag'
  if (row.recipePath.endsWith('/FormaOmegaBlueprint')) return 'test item'
  if (row.parentName === '/Lotus/Types/Items/ShipFeatureItems/Railjack/RailjackHullFeatureItem'
    || row.recipePath === '/Lotus/Types/Items/ShipFeatureItems/Railjack/RailjackHullFeatureItemBlueprint') return 'Dry Dock'
  if (['/Lotus/Types/Recipes/SolarisRecipes/Arcanes/BulletToBatteryBlueprint',
    '/Lotus/Types/Recipes/SolarisRecipes/Arcanes/EnergyEfficiencyOnHeadshotBlueprint',
    '/Lotus/Types/Recipes/SolarisRecipes/Arcanes/EyeInTheSkyBlueprint'].includes(row.recipePath)) return 'vendor'
  return null
}
const TAB_LABEL_TO_ID = {
  Warframe: 'warframes',
  Primary: 'primary',
  Secondary: 'secondary',
  Melee: 'melee',
  Modular: 'modular',
  Arch: 'arch',
  Companion: 'companion',
  Gear: 'gear',
  'Landing Craft': 'landing_craft',
  Appearance: 'appearance',
  Miscellaneous: 'misc',
}
const tabsTableByRecipe = new Map(
  fs.readFileSync(new URL('../fixtures/foundry-tabs.tsv', import.meta.url), 'utf8')
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim())
    .slice(1)
    .map((line) => {
      const [, recipePath, , expectedTab] = line.split('\t')
      return [recipePath, TAB_LABEL_TO_ID[expectedTab] ?? 'LEFT']
    }),
)

const EXPECTED_TAB = (row) => {
  if (LEAVE_REASONS(row)) return 'LEFT'
  const fromTable = tabsTableByRecipe.get(row.recipePath)
  if (fromTable) return fromTable
  if (row.group === 'skins' || (row.group === 'component_blueprints' && row.productCategory === 'WeaponSkins')) return 'appearance'
  if (row.group === 'consumables'
    || (row.group === 'other' && (row.parentName === '/Lotus/Types/Game/Restorative' || row.parentName === '/Lotus/Types/Game/SummonNpcItem'))
    || (row.group === 'quest' && row.parentName === '/Lotus/Types/Restoratives/TitaniaQuest/SpecterSummonBase')) return 'gear'
  if (row.productCategory === 'Ships' || row.parentName === '/Lotus/Types/Items/MiscItems/ShipComponentItem') return 'landing_craft'
  if (row.productCategory === 'LongGuns') return 'primary'
  return 'misc'
}
const EXPECTED_PLACE = (row) => EXPECTED_TAB(row) === 'LEFT' ? 'LEFT THE FOUNDRY' : EXPECTED_TAB(row)

const TAB_IDS = ['all', 'warframes', 'primary', 'secondary', 'melee', 'modular', 'arch', 'companion', 'gear', 'landing_craft', 'appearance', 'misc']

let harness, liveInventory, resolveAnyImage
test.before(async () => {
  harness = await loadRealHarness({ dataDir, locale: 'en' })
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  ;({ resolveAnyImage } = await import('../../src/lib/warframeUtils.js'))
  liveInventory = read('user/inventory.json')
  harness.parsed = parseInventory(liveInventory, harness.exportsBundle, harness.dict, 'en', null)
  harness.rows = {}
  for (const id of TAB_IDS) harness.rows[id] = selectRows(harness.parsed, id, harness, resolveAnyImage, () => false, compareText)
})

test('every stay item lands in its expected tab with a real recipe, nothing left over', (t) => {
  const stay = tsvRows.filter((row) => !LEAVE_REASONS(row))
  for (const tab of ['appearance', 'gear', 'landing_craft', 'primary', 'secondary', 'melee', 'modular', 'warframes', 'arch', 'misc']) {
    const expected = stay.filter((row) => EXPECTED_TAB(row) === tab)
    const inTab = harness.rows[tab]
    for (const row of expected) {
      const matches = inTab.filter((item) => item.unique_name === row.resultPath)
      assert.equal(matches.length, 1, `${tab}: ${row.resultPath} (first 5 problems: ${JSON.stringify(inTab.slice(0, 5).map((i) => i.unique_name))})`)
      for (const item of matches) {
        assert.ok(item.recipe, `recipe attached: ${row.resultPath}`)
        assert.ok(Array.isArray(item.recipe.ingredients), `ingredients present: ${row.resultPath}`)
      }
    }
    t.diagnostic(`${tab}: ${expected.length}/${expected.length} stay items present`)
  }
})

test('leave-list items (hidden, test, Dry Dock, vendor) appear on no Foundry tab', () => {
  const leaving = tsvRows.filter((row) => LEAVE_REASONS(row))
  const goneRecipes = new Set(leaving.map((row) => row.recipePath))
  // No Foundry tab row may be backed by a leaving recipe (hidden/test/Dry
  // Dock/vendor recipes are gone from the parse output entirely).
  for (const id of TAB_IDS) {
    for (const item of harness.rows[id]) {
      assert.ok(!goneRecipes.has(item.recipe?.uniqueName), `${id} recipe ${item.recipe?.uniqueName} is a leaving recipe`)
    }
  }
  // None of the leaving recipes survive anywhere in the parsed craftable list.
  const craftableByRecipe = new Set(harness.parsed.craftable.map((recipe) => recipe.uniqueName))
  for (const recipePath of goneRecipes) {
    assert.ok(!craftableByRecipe.has(recipePath), `leaving recipe still in craftable: ${recipePath}`)
  }
  // None of the leaving results sit in any of the parser's new Foundry
  // catalogs (the normal equipment catalog rows for an item like a Kubrow
  // are not the recipe's doing and keep existing).
  const goneResults = new Set(leaving.map((row) => row.resultPath))
  for (const key of ['foundry_misc_catalog', 'foundry_appearance_catalog', 'foundry_gear_catalog', 'foundry_landing_craft_catalog', 'foundry_primary_catalog', 'foundry_warframe_catalog', 'foundry_secondary_catalog', 'foundry_melee_catalog', 'foundry_modular_catalog', 'foundry_arch_catalog']) {
    for (const item of harness.parsed[key] ?? []) {
      assert.ok(!goneResults.has(item.unique_name), `${key} still lists ${item.unique_name}`)
    }
  }
  // Every hidden game record among the old tab's recipes left with it.
  const hiddenRecipes = leaving.filter((row) => row.hidden)
  assert.ok(hiddenRecipes.length > 100, `hidden count sanity: ${hiddenRecipes.length}`)
})

test('no tab shows the same result twice', () => {
  for (const id of TAB_IDS) {
    const counts = new Map()
    for (const item of harness.rows[id]) counts.set(item.unique_name, (counts.get(item.unique_name) ?? 0) + 1)
    const dupes = [...counts.entries()].filter(([, n]) => n > 1)
    assert.equal(dupes.length, 0, `${id} duplicates (first 5: ${JSON.stringify(dupes.slice(0, 5))})`)
  }
})

test('per-tab counts, before and after, optionally written to FOUNDRY_MOVES_OUT', (t) => {
  const perTab = {}
  for (const id of TAB_IDS) perTab[id] = harness.rows[id].length
  // Before the change: the whole 1,045-item tsv sat in the one unclickable
  // "More Recipes" list. We never assert on the owner's inventory counts -
  // these are diagnostic prints only.
  t.diagnostic(`before: more_recipes=${tsvRows.length} (all in one unclickable list)`)
  t.diagnostic(`after: ${JSON.stringify(perTab)}`)
  const lines = ['name\trecipe_path\told group\tnew place\treason']
  const placeByResult = new Map()
  for (const id of TAB_IDS) {
    for (const item of harness.rows[id]) {
      if (!placeByResult.has(item.unique_name)) placeByResult.set(item.unique_name, id)
    }
  }
  const tabLabels = { warframes: 'Warframe', primary: 'Primary', secondary: 'Secondary', melee: 'Melee', modular: 'Modular', arch: 'Arch', companion: 'Companion', appearance: 'Appearance', gear: 'Gear', landing_craft: 'Landing Craft', misc: 'Miscellaneous' }
  for (const row of tsvRows) {
    const leave = LEAVE_REASONS(row)
    const reason = leave ?? 'kept'
    const place = leave ? 'LEFT THE FOUNDRY' : (tabLabels[placeByResult.get(row.resultPath)] ?? tabLabels[EXPECTED_TAB(row)])
    lines.push(`${row.name}\t${row.recipePath}\t${row.group}\t${place}\t${reason}`)
  }
  if (process.env.FOUNDRY_MOVES_OUT) fs.writeFileSync(process.env.FOUNDRY_MOVES_OUT, lines.join('\n') + '\n')
  t.diagnostic(`FOUNDRY_MOVES.tsv rows: ${lines.length - 1}`)
  assert.equal(lines.length - 1, tsvRows.length)
  const byPlace = {}
  for (const line of lines.slice(1)) byPlace[line.split('\t')[3]] = (byPlace[line.split('\t')[3]] ?? 0) + 1
  t.diagnostic(`moves: ${JSON.stringify(byPlace)}`)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'
import { compareText } from '../src/lib/textCompare.js'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR

const source = fs.readFileSync(new URL('../src/screens/Foundry.jsx', import.meta.url), 'utf8')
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
const TAB_IDS = Object.values(TAB_LABEL_TO_ID)

const tsvLines = fs.readFileSync(new URL('./fixtures/foundry-tabs.tsv', import.meta.url), 'utf8')
  .split('\n')
  .map((line) => line.replace(/\r$/, ''))
  .filter((line) => line.trim())
  .slice(1)
  .map((line) => {
    const [name, recipe_path, result_path, expected_tab, quest_item] = line.split('\t')
    return { name, recipe_path, result_path, expected_tab, quest_item }
  })

const harness = await loadRealHarness({ dataDir, locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const inventory = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const parsed = parseInventory(inventory, harness.exportsBundle, harness.dict, 'en', null)

const tabUniqueNames = {}
for (const id of TAB_IDS) {
  const rows = selectRows(parsed, id, harness, () => null, () => false, compareText)
  tabUniqueNames[id] = new Set(rows.map((item) => item.unique_name))
}

test('every foundry-tabs.tsv row lands on its expected Foundry tab (and NOT-IN-FOUNDRY appears on no tab)', () => {
  const mismatches = []
  for (const row of tsvLines) {
    const actualTabs = TAB_IDS.filter((id) => tabUniqueNames[id].has(row.result_path))
    if (row.expected_tab === 'NOT-IN-FOUNDRY') {
      if (actualTabs.length > 0) {
        mismatches.push({ name: row.name, result_path: row.result_path, expected: 'NOT-IN-FOUNDRY', actual: actualTabs })
      }
    } else {
      const expectedId = TAB_LABEL_TO_ID[row.expected_tab]
      if (!expectedId || !actualTabs.includes(expectedId)) {
        mismatches.push({ name: row.name, result_path: row.result_path, expected: expectedId || row.expected_tab, actual: actualTabs })
      }
    }
  }
  assert.equal(
    mismatches.length,
    0,
    `${mismatches.length} mismatches (first 5: ${JSON.stringify(mismatches.slice(0, 5))})`,
  )
})

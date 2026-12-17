import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'
import { compareText } from '../src/lib/textCompare.js'

// TASK-126E: the Foundry "All" tab must list every item that appears on any
// other Foundry tab. A speed workaround used to hide the ~900 rows of the
// Miscellaneous/Appearance/Gear/Landing Craft/Primary catalogs from All, so
// All held ~1,212 items instead of ~1,776. The selection code is read straight
// out of src/screens/Foundry.jsx (same technique as
// tests/inventory/foundry-misc-recipes.test.mjs), so this test runs the
// screen's real rules against the real saved game data without the app.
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

// Every tab except "all" itself; ready_to_build and in_progress are computed
// states (filters of the same rows), so their items add nothing the data tabs
// have not already contributed to the union.
const DATA_TABS = ['warframes', 'primary', 'secondary', 'melee', 'modular', 'arch', 'companion', 'gear', 'landing_craft', 'appearance', 'misc', 'ready_to_build', 'in_progress']

const harness = await loadRealHarness({ dataDir, locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const inventory = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const parsed = parseInventory(inventory, harness.exportsBundle, harness.dict, 'en', null)
const rows = {}
for (const id of [...DATA_TABS, 'all']) {
  rows[id] = selectRows(parsed, id, harness, () => null, () => false, compareText)
}

test('All tab lists every unique item from every other Foundry tab', () => {
  const allNames = new Set(rows.all.map((item) => item.unique_name))
  const union = new Set()
  for (const tab of DATA_TABS) for (const item of rows[tab]) union.add(item.unique_name)
  const missing = [...union].filter((name) => !allNames.has(name))
  assert.equal(missing.length, 0, `All is missing ${missing.length} items of the other tabs (first 5: ${JSON.stringify(missing.slice(0, 5))})`)
})

test('All tab count equals the union of the other tabs', () => {
  const union = new Set()
  for (const tab of DATA_TABS) for (const item of rows[tab]) union.add(item.unique_name)
  // ALL_KEYS contains `kdrives`, a bucket with no dedicated tab, whose craftable
  // rows legitimately only ever appear on All. Selected through the same memo
  // rules by feeding a proxy that exposes only the solo buckets.
  const allKeys = source.match(/const ALL_KEYS = \[([^\]]*)\]/)[1].split(',').map((raw) => raw.trim().replace(/^'|'$/g, '')).filter(Boolean)
  const catSource = section('const CATEGORIES =', 'const ALL_KEYS =')
  const tabKeys = new Set()
  for (const match of catSource.matchAll(/keys: \[([^\]]*)\]/g)) {
    for (const part of match[1].split(',')) {
      const key = part.trim().replace(/^'|'$/g, '')
      if (key) tabKeys.add(key)
    }
  }
  const soloKeys = new Set([...new Set(allKeys)].filter((key) => !tabKeys.has(key)))
  const soloUniverse = new Proxy(parsed, { get: (target, key) => (key === 'craftable' ? target.craftable : soloKeys.has(key) ? target[key] : []) })
  const soloRows = selectRows(soloUniverse, 'all', harness, () => null, () => false, compareText)
  const soloExtras = [...new Set(soloRows.map((item) => item.unique_name))].filter((name) => !union.has(name))
  const allOnly = rows.all.filter((item) => !union.has(item.unique_name) && !soloExtras.includes(item.unique_name))
  assert.equal(rows.all.length, union.size + soloExtras.length, `All count ${rows.all.length} != union ${union.size} + solo-key extras ${soloExtras.length} (first 5 unexplained: ${JSON.stringify(allOnly.slice(0, 5).map((item) => item.unique_name))})`)
})

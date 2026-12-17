import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as moduleApi from 'node:module'
moduleApi.registerHooks?.({ resolve(spec, context, next) {
  if (spec === './logging/tauri') return { url: 'data:text/javascript,export const invoke=async()=>null;', shortCircuit: true }
  if (spec === '@tauri-apps/api/core') return { url: 'data:text/javascript,export const invoke=async()=>null;export const convertFileSrc=x=>x;', shortCircuit: true }
  try { return next(spec, context) } catch { return next(spec + '.js', context) }
}, load(url, context, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: `export default ${readFileSync(fileURLToPath(url), 'utf8')}`, shortCircuit: true }
  return next(url, context)
} })
import { applyDeLocale } from '../src/lib/deLocale.js'
const { parseInventory } = await import('../src/lib/inventoryParser.js')

const extractorNames = ['BasicResourceDrone', 'AdvancedResourceDrone', 'BasicUcResourceDrone', 'AdvancedUcResourceDrone']
const drones = [...extractorNames, 'LandscapeTrapLight', 'VoidTraderResourceDrone'].map((leaf, i) => ({
  uniqueName: `/Lotus/Types/Ship/${leaf}`, name: `Sample drone ${i}`, description: `Drone description ${i}`, binCount: 1,
}))
const bundles = Array.from({ length: 52 }, (_, i) => ({
  uniqueName: `/Lotus/Upgrades/Mods/FusionBundles/Sample${i}`,
  description: i === 0 ? 'Consumed to upgrade the Railjack Grid and Avionics.' : 'Consumed to upgrade Mods.',
  fusionPoints: (i + 1) * 150,
}))
const other = { uniqueName: '/Lotus/StoreItems/Types/BoosterPacks/BaroTreasureBox', name: 'Void Surplus', description: 'Sample box description.' }
const exports = {
  ExportDrones: { ExportDrones: drones }, ExportFusionBundles: { ExportFusionBundles: bundles },
  ExportSortieRewards: { ExportSortieRewards: [], ExportOther: [other] },
}

test('TASK-242: all 59 official rows become named cards with descriptions and categories', () => {
  const bundle = exports
  const parsed = parseInventory({ Drones: [{ ItemType: drones[0].uniqueName, ItemCount: 2 }] }, bundle, {})
  for (const row of [...drones, ...bundles, other]) {
    const cards = parsed.all.filter(item => item.unique_name === row.uniqueName)
    assert.equal(cards.length, 1, row.uniqueName)
    assert.equal(cards[0].description, row.description)
    assert.ok(cards[0].name && !cards[0].name.startsWith('/'))
    const category = extractorNames.some(leaf => row.uniqueName.endsWith('/' + leaf)) ? 'parts'
      : drones.includes(row) ? 'consumables' : 'resources'
    assert.equal(cards[0].category, category)
    assert.ok((category === 'consumables' ? parsed.consumables_catalog : parsed[category]).includes(cards[0]))
  }
  assert.equal(parsed.extractors.length, 4)
  assert.equal(parsed.extractors[0].quantity, 2)
  assert.equal(parsed.extractors[0].owned, true)
  assert.equal(parsed.all.find(item => item.unique_name === bundles[0].uniqueName).name, 'Railjack Endo 150')
})

test('TASK-242: literal translations reach the new catalog tables', () => {
  const bundle = exports
  const localized = applyDeLocale(bundle, {
    DeLocale_ExportFusionBundles: { ExportFusionBundles: [{ ...bundles[0], description: 'Translated Endo description.' }] },
    DeLocale_ExportSortieRewards: { ExportSortieRewards: [], ExportOther: [{ ...other, name: 'Translated box' }] },
  }, 'fr')
  const parsed = parseInventory({}, localized, {})
  assert.equal(parsed.all.find(item => item.unique_name === bundles[0].uniqueName)?.description, 'Translated Endo description.')
  assert.equal(parsed.all.find(item => item.unique_name === other.uniqueName)?.name, 'Translated box')
})

test('TASK-242: saved official English catalogs are loaded independently of display language', () => {
  const main = readFileSync('src-tauri/src/main.rs', 'utf8')
  const beforeLocaleGate = main.slice(main.indexOf('async fn load_all_exports'), main.indexOf('    if locale != "en"', main.indexOf('async fn load_all_exports')))
  assert.match(beforeLocaleGate, /DE_ENGLISH_EXTRA_CATEGORIES/)
  assert.match(beforeLocaleGate, /format!\("\{\}_en\.json", category\)/)
})

test('TASK-242: each card uses existing acquisition evidence or the honest unknown-source result', async () => {
  const { getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js')
  const parsed = parseInventory({}, exports, {})
  for (const row of [...drones, ...bundles, other]) {
    const item = parsed.all.find(item => item.unique_name === row.uniqueName)
    assert.ok(item)
    const result = getAcquisitionInfo(item.unique_name, item.name, {}, {})
    assert.ok(result.sources.some(source => source.text) || result.unresearched || result.vaulted, item.name)
  }
})

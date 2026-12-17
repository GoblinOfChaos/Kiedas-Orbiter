import { test as nodeTest, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'
import { awardsMastery } from '../../src/lib/masteryState.js'
import { loadRailjackHarness } from '../helpers/railjack-harness.mjs'

const results = []
const test = (name, check) => nodeTest(name, async () => {
  try {
    await check()
    results.push({ name, result: 'pass' })
  } catch (error) {
    results.push({ name, result: 'fail', detail: error.stack })
    throw error
  }
})
after(() => {
  fs.mkdirSync('tests/.cache', { recursive: true })
  fs.writeFileSync('tests/.cache/task114-results.json', JSON.stringify(results, null, 2))
  fs.writeFileSync('tests/.cache/task114-evidence.json', JSON.stringify({
    namedWeapons: namedWeapons.length,
    listedWeapons: (parsed.railjack ?? []).filter((item) => item.railjack_type === 'weapons').length,
    ownedWeapons: (parsed.railjack ?? []).filter((item) => item.railjack_type === 'weapons' && item.owned).length,
    installedWeapons: raw.CrewShipWeapons.length,
    listedShipUpgrades: (parsed.railjack ?? []).filter((item) => item.railjack_part).length,
    ownedShipUpgrades: (parsed.railjack ?? []).filter((item) => item.railjack_part && item.owned).length,
    shipUpgradesInParts: parsed.parts.filter((item) => item.railjack_part).length,
    hiddenFocusUpgrades: raw.FocusUpgrades.length,
  }, null, 2))
})

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const official = JSON.parse(fs.readFileSync(path.join(dataDir, 'export/de/ExportWeapons_en.json'), 'utf8'))
const namedWeapons = official.ExportRailjackWeapons.filter((entry) => entry.name && !entry.name.startsWith('/'))
const weaponPaths = new Set(namedWeapons.map((entry) => entry.uniqueName))
const partPrefix = '/Lotus/Upgrades/Skins/RailJack/'
const harness = await loadRealHarness({ dataDir, locale: 'en' })
// Model the refreshed saved file in memory, never changing the player's files.
const exportsBundle = {
  ...harness.exportsBundle,
  ExportWeapons: {
    ...harness.exportsBundle.ExportWeapons,
    ...Object.fromEntries(namedWeapons.map((entry) => [entry.uniqueName, entry])),
  },
}
const parsed = parseInventory(raw, exportsBundle, harness.dict, 'en', null)
const original = parseInventory(raw, harness.exportsBundle, harness.dict, 'en', null)

test('Railjack lists every officially named weapon with its exact name and official picture', () => {
  const weapons = (parsed.railjack ?? []).filter((item) => item.railjack_type === 'weapons')
  assert.equal(weapons.length, namedWeapons.length)
  const byPath = new Map(weapons.map((item) => [item.unique_name, item]))
  const manifest = new Map(JSON.parse(fs.readFileSync(path.join(dataDir, 'export/de/ExportManifest.json'), 'utf8')).Manifest.map((entry) => [entry.uniqueName, entry.textureLocation]))
  for (const entry of namedWeapons) {
    const item = byPath.get(entry.uniqueName)
    assert.ok(item, `missing ${entry.uniqueName}`)
    assert.equal(item.name, entry.name)
    assert.equal(item.image, `asset-cache://content.warframe.com/PublicExport${manifest.get(entry.uniqueName)}`)
    assert.equal(typeof item.owned, 'boolean')
    assert.equal(item.masterable, false)
    assert.equal(item.mastery_xp, 0)
    assert.equal(item.max_mastery_xp, 0)
    assert.equal(awardsMastery(item), false)
  }
})

test('real save: every owned Railjack weapon, including installed ones, is owned without duplication', () => {
  const expected = new Set([...(raw.CrewShipRawSalvage ?? []), ...(raw.CrewShipWeapons ?? [])]
    .map((entry) => entry.ItemType).filter((key) => weaponPaths.has(key)))
  const weapons = (parsed.railjack ?? []).filter((item) => item.railjack_type === 'weapons')
  assert.deepEqual(new Set(weapons.filter((item) => item.owned).map((item) => item.unique_name)), expected)
  for (const entry of raw.CrewShipWeapons ?? []) {
    const item = weapons.find((item) => item.unique_name === entry.ItemType)
    assert.equal(item?.owned, true)
    assert.equal(item.quantity, Math.max(
      raw.CrewShipRawSalvage.filter((record) => record.ItemType === entry.ItemType).reduce((sum, record) => sum + (record.ItemCount ?? 1), 0),
      raw.CrewShipWeapons.filter((record) => record.ItemType === entry.ItemType).length,
    ))
  }
  console.log(`Railjack proof: ${namedWeapons.length} named weapons; ${expected.size} owned; ${raw.CrewShipWeapons.length} installed.`)
})

test('installed weapons remain owned when there is no salvage list', () => {
  const installedOnly = parseInventory({ CrewShipWeapons: raw.CrewShipWeapons }, exportsBundle, harness.dict, 'en', null)
  for (const entry of raw.CrewShipWeapons) {
    assert.equal(installedOnly.railjack?.find((item) => item.unique_name === entry.ItemType)?.owned, true)
  }
})

test('ship upgrades move from Parts to Railjack with ownership and pictures unchanged; Focus stays hidden', () => {
  const previousParts = (original.railjack ?? original.parts).filter((item) => item.railjack_part)
  assert.ok(previousParts.length > 0)
  const upgrades = (parsed.railjack ?? []).filter((item) => item.railjack_type === 'ship_upgrades')
  assert.equal(upgrades.length, previousParts.length)
  for (const previous of previousParts) {
    const item = upgrades.find((entry) => entry.unique_name === previous.unique_name)
    for (const field of ['name', 'image', 'owned', 'quantity']) assert.equal(item?.[field], previous[field])
  }
  assert.equal(parsed.parts.some((item) => item.railjack_part || item.unique_name.startsWith(partPrefix)), false)
  const focusUpgrades = new Set((raw.FocusUpgrades ?? []).map((entry) => entry.ItemType))
  assert.ok(focusUpgrades.size > 0, 'real save must supply Focus upgrades for this check')
  assert.equal(parsed.all.some((item) => focusUpgrades.has(item.unique_name)), false)
  assert.deepEqual(parsed.all.filter((item) => /\/Focus\//i.test(item.unique_name)), original.all.filter((item) => /\/Focus\//i.test(item.unique_name)), 'existing Focus lenses remain unchanged')
  console.log(`Railjack proof: ${upgrades.filter((item) => item.owned).length} owned ship upgrade types; no Focus upgrade rows.`)
})

test('Railjack never enters Weapons and leaves ordinary equipment and mastery totals unchanged', () => {
  assert.equal(parsed.weapons.some((item) => weaponPaths.has(item.unique_name)), false)
  for (const category of ['warframes', 'weapons', 'primary', 'secondary', 'melee', 'kitguns', 'zaws', 'companions', 'archweapons', 'archwings', 'necramechs', 'amps', 'kdrives']) {
    assert.deepEqual(parsed[category], original[category], `${category} changed`)
  }
})

test('tab appears between Landing Craft and Resources and offers Weapons / Ship upgrades', () => {
  const source = fs.readFileSync('src/screens/Inventory.jsx', 'utf8')
  assert.match(source, /id: 'landing_craft'[^\n]*\n\s*\{ id: 'railjack', label: t\('ui.inventory.tab_railjack'\) === 'ui.inventory.tab_railjack' \? 'Railjack' : t\('ui.inventory.tab_railjack'\) \},\n\s*\{ id: 'resources'/)
  assert.match(source, /activeTab === 'railjack'/)
  assert.match(source, /filterRailjackItems\(inventoryData\.railjack/)
  assert.match(source, /Ship upgrades/)
})

test('changed screen and data-loading files have valid JavaScript and JSX syntax without a build', () => {
  const require = createRequire(import.meta.url)
  const reactPluginRequire = createRequire(require.resolve('@vitejs/plugin-react'))
  const { parse } = reactPluginRequire('@babel/parser')
  for (const file of ['src/screens/Inventory.jsx', 'src/contexts/MonitoringContext.jsx', 'src/contexts/MirroredMonitoringProvider.jsx', 'src/lib/inventoryParser.js', 'src/lib/railjack.js']) {
    assert.doesNotThrow(() => parse(fs.readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['jsx', 'importAttributes'] }), file)
  }
})

test('shared loader supplies Railjack to the app and hidden checks from the cached official file', async () => {
  const { loadRailjackWeapons, filterRailjackItems } = await import('../../src/lib/railjack.js')
  const paths = []
  const enriched = await loadRailjackWeapons(harness.exportsBundle, async (relative) => {
    paths.push(relative)
    return fs.readFileSync(path.join(dataDir, relative.replace(/^data\//, '')))
  })
  assert.deepEqual(paths, ['data/export/de/ExportWeapons_en.json'])
  for (const entry of namedWeapons) assert.deepEqual(enriched.ExportWeapons[entry.uniqueName], entry)
  for (const [key, entry] of Object.entries(harness.exportsBundle.ExportWeapons)) {
    if (!weaponPaths.has(key)) assert.deepEqual(enriched.ExportWeapons[key], entry)
  }
  const loaded = parseInventory(raw, enriched, harness.dict, 'en', null)
  assert.deepEqual(loaded.railjack, parsed.railjack)
  const headless = await loadRailjackHarness({ dataDir, locale: 'en' })
  assert.deepEqual(parseInventory(raw, headless.exportsBundle, headless.dict, 'en', null).railjack, parsed.railjack)
  assert.equal(filterRailjackItems(loaded.railjack, 'weapons').length, namedWeapons.length)
  assert.ok(filterRailjackItems(loaded.railjack, 'ship_upgrades').every((item) => item.railjack_part))
  assert.equal(filterRailjackItems(loaded.railjack, 'all').length, loaded.railjack.length)
  assert.equal(await loadRailjackWeapons(harness.exportsBundle, async () => { throw new Error('missing optional cache') }), harness.exportsBundle)
  for (const file of ['src/contexts/MonitoringContext.jsx', 'src/contexts/MirroredMonitoringProvider.jsx']) {
    assert.match(fs.readFileSync(file, 'utf8'), /await loadRailjackWeapons\(/)
  }
})

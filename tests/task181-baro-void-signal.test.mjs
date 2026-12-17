// TASK-181: the Baro Void-Signal key must appear as exactly one Inventory card
// (Gear/consumables category), named from the DE dictionary, with its verified
// route (Baro Ki'Teer, 100 Ducats + 25,000 Credits) in the HOW TO OBTAIN panel.
// No other ExportKeys entry may appear.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const harness = await loadRealHarness({ dataDir, locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const { buildInventoryAllTab } = await import('../src/lib/inventoryAllTab.js')
const { itemMatchesSearch } = await import('../src/lib/inventorySearch.js')

const rawInventory = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const parsed = parseInventory(rawInventory, harness.exportsBundle, harness.dict, 'en', null)
const allTab = buildInventoryAllTab(parsed)

const KEY = '/Lotus/Types/Keys/WeeklyMissions/BaroWeeklyMission'

test('1. Searching Void-Signal on the Inventory All tab finds exactly one card', () => {
  const rows = allTab.filter(i => i.unique_name === KEY)
  assert.equal(rows.length, 1, 'expected 1 card, found ' + rows.length)
  assert.ok(itemMatchesSearch(rows[0], ['void-signal']), 'card not found by search "Void-Signal"')
})

test('2. The card is named Baro Void-Signal (Gear category)', () => {
  const row = allTab.find(i => i.unique_name === KEY)
  assert.equal(row?.name, 'Baro Void-Signal')
  assert.equal(row?.category, 'consumables')
})

test('3. No other WeeklyMissions key is listed', () => {
  const others = allTab.filter(i => typeof i.unique_name === 'string'
    && i.unique_name.includes('/WeeklyMissions/') && i.unique_name !== KEY)
  assert.equal(others.length, 0, 'first 5: ' + JSON.stringify(others.slice(0, 5).map(i => i.unique_name)))
})

test('4. Owned state matches the player saved Keys list', () => {
  const row = allTab.find(i => i.unique_name === KEY)
  const ownedInRaw = (rawInventory.Keys ?? []).some(k => k.ItemType === KEY)
  assert.equal(row?.owned, ownedInRaw, `card owned=${row?.owned}, raw Keys owned=${ownedInRaw}`)
})

test('5. HOW TO OBTAIN panel contains 100 Ducats and 25,000 Credits', async () => {
  const info = await import('../src/lib/acquisitionInfo.js')
  const { buildDropIndex } = await import('../src/lib/dropsParser.js')
  const data = harness.exportsBundle
  const indexes = info.buildAllAcquisitionIndexes(data)
  const drops = buildDropIndex(data)
  const row = allTab.find(i => i.unique_name === KEY)
  const sources = info.getAcquisitionInfo(
    KEY, row?.name || '', drops, data.AcquisitionOverrides,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex,
  ).sources
  const texts = sources.map(r => String(r.text || ''))
  assert.ok(texts.some(t => t.includes('25,000 Credits')), 'no 25,000 Credits row: ' + JSON.stringify(texts.slice(0, 5)))
  assert.ok(texts.some(t => t.includes('100 Ducats')), 'no 100 Ducats row: ' + JSON.stringify(texts.slice(0, 5)))
})

test('6. The card has a picture, and the saved picture file exists in the app files', () => {
  const row = allTab.find(i => i.unique_name === KEY)
  assert.equal(row?.image, 'asset-cache://browse.wf/wiki/BaroVoid-Signal.png')
  assert.ok(fs.existsSync(path.join('src-tauri/data/assets/ui/wiki/BaroVoid-Signal.png')))
})

test('7. HOW TO OBTAIN lists only how to get the key, not what the mission rewards', async () => {
  const info = await import('../src/lib/acquisitionInfo.js')
  const { buildDropIndex } = await import('../src/lib/dropsParser.js')
  const data = harness.exportsBundle
  const indexes = info.buildAllAcquisitionIndexes(data)
  const drops = buildDropIndex(data)
  const row = allTab.find(i => i.unique_name === KEY)
  const sources = info.getAcquisitionInfo(
    KEY, row?.name || '', drops, data.AcquisitionOverrides,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex,
  ).sources
  const texts = sources.map(r => String(r.text || ''))
  assert.ok(!texts.some(t => /Desert Skate Specter/.test(t)), 'mission reward line shown: ' + JSON.stringify(texts))
  assert.ok(texts.some(t => t.includes('100 Ducats')), 'Baro sale line missing: ' + JSON.stringify(texts))
  assert.equal(texts.length, 1, 'expected exactly one line, got ' + JSON.stringify(texts))
  assert.ok(texts[0].includes('Inaros Prime'), 'the Inaros Prime condition is missing: ' + texts[0])
})

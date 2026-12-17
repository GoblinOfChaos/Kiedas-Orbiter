import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const { exportsBundle: exportData } = await loadRealHarness({ locale: 'en' })
const infoModule = await import('../src/lib/acquisitionInfo.js')
const indexes = infoModule.buildAllAcquisitionIndexes(exportData)
const dropsModule = await import('../src/lib/dropsParser.js')
const convertModule = await import('../src/lib/deDropTables/convert.js')
const withDeDrops = convertModule.DE_DROP_TABLES_ENABLED && exportData?.DEDropTables
  ? { ...exportData, DropsAll: convertModule.convertDeDropTables(exportData.DEDropTables, exportData.DropsAll) }
  : exportData
const dropIdx = dropsModule.buildDropIndex(withDeDrops)

const OVERRIDES_PATH = fs.existsSync(`${DEFAULT_DATA_DIR}/assets/data/acquisition_overrides.json`)
  ? `${DEFAULT_DATA_DIR}/assets/data/acquisition_overrides.json`
  : 'src-tauri/data/assets/data/acquisition_overrides.json'
const overrides = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8'))

function infoFor(uniqueName, displayName) {
  return infoModule.getAcquisitionInfo(
    uniqueName,
    displayName,
    dropIdx,
    overrides,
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
}

const ENKAUS_PARTS = [
  { partPath: '/Lotus/Types/Recipes/Weapons/WeaponParts/EnkausBarrel', bpPath: '/Lotus/Types/Recipes/Weapons/WeaponParts/EnkausBarrelBlueprint', name: 'Enkaus Barrel' },
  { partPath: '/Lotus/Types/Recipes/Weapons/WeaponParts/EnkausReceiver', bpPath: '/Lotus/Types/Recipes/Weapons/WeaponParts/EnkausReceiverBlueprint', name: 'Enkaus Receiver' },
  { partPath: '/Lotus/Types/Recipes/Weapons/WeaponParts/EnkausStock', bpPath: '/Lotus/Types/Recipes/Weapons/WeaponParts/EnkausStockBlueprint', name: 'Enkaus Stock' },
]

const rowText = (s) => String(s?.text || s?.nodeName || s?.relicName || s?.location || '')

test('Aspirant Zorba items never say Zorba in Fortuna and use Aspirant Zorba (any Relay)', () => {
  const enkausInfo = infoFor('/Lotus/Types/Recipes/Weapons/EnkausBlueprint', 'Enkaus')
  const enkausTexts = (enkausInfo.sources || []).map(rowText)
  assert.ok(!enkausTexts.some((t) => /Zorba in Fortuna/i.test(t)), `unexpected "Zorba in Fortuna": ${JSON.stringify(enkausTexts)}`)
  assert.ok(enkausTexts.some((t) => /Aspirant Zorba \(any Relay\)/.test(t)), `missing "Aspirant Zorba (any Relay)" in ${JSON.stringify(enkausTexts)}`)
  assert.ok(enkausTexts.some((t) => /1,?200x?\s+Atramentum/i.test(t)), `missing 1200 Atramentum price in ${JSON.stringify(enkausTexts)}`)
})

test('Enkaus Barrel, Receiver, and Stock (built parts and blueprints) keep Vesper Relay and show Aspirant Zorba with 400 Atramentum', () => {
  const barrelBuilt = infoFor(ENKAUS_PARTS[0].partPath, ENKAUS_PARTS[0].name)
  console.log('Enkaus Barrel lines:', JSON.stringify((barrelBuilt.sources || []).map(rowText)))

  for (const part of ENKAUS_PARTS) {
    for (const key of [part.partPath, part.bpPath]) {
      const info = infoFor(key, part.name)
      const texts = (info.sources || []).map(rowText)
      assert.ok(!texts.some((t) => /Zorba in Fortuna/i.test(t)), `${key} still says Zorba in Fortuna: ${JSON.stringify(texts)}`)
      assert.ok(texts.some((t) => /Vesper Relay/i.test(t)), `${key} missing Vesper Relay: ${JSON.stringify(texts)}`)
      assert.ok(texts.some((t) => /Aspirant Zorba \(any Relay\)/.test(t)), `${key} missing Aspirant Zorba (any Relay): ${JSON.stringify(texts)}`)
      assert.ok(texts.some((t) => /400x?\s+Atramentum/i.test(t)), `${key} missing 400 Atramentum price: ${JSON.stringify(texts)}`)
    }
  }
})

// After regenerating the saved wiki data, the 13 newly shown arcanes and Laika Hound Skin each get a real way-to-get line.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const { exportsBundle, dict } = await loadRealHarness({ locale: 'en' })
const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js')
const { loadAcquisitionData } = await import('../src/lib/acquisitionData.js')
await loadAcquisitionData()
const ix = buildAllAcquisitionIndexes(exportsBundle)
const NAMES = ['Arcane Barricade', 'Secondary Targe', 'Arcane Rapport', 'Secondary Dauntless', 'Primary Darkshot', 'Arcane Excision', 'Arcane Glacier', 'Arcane Thermodynamic', 'Melee Scourge', 'Shotgun Chipflip', 'Magus Phase', 'Arcane Transposition', 'Arcane Investment', 'Laika Hound Skin']
const found = new Map()
for (const table of Object.values(exportsBundle)) {
  if (!table || typeof table !== 'object') continue
  for (const [key, entry] of Object.entries(table)) {
    const name = dict[entry?.name] || entry?.name
    if (typeof name === 'string' && NAMES.includes(name) && key.startsWith('/')) found.set(name, key)
  }
}

for (const name of NAMES) {
  test(` has a real way-to-get line`, () => {
    const uniqueName = found.get(name)
    assert.ok(uniqueName, ` is in the official data`)
    const result = getAcquisitionInfo(uniqueName, name, null, exportsBundle.AcquisitionOverrides || {}, null, ix.marketIndex, ix.bundleIndex, ix.syndicateIndex, ix.wikiSigilIndex, ix.wikiVendorIndex, ix.wikiTennoGenIndex, ix.wikiBaroIndex, ix.exportVendorIndex, ix.alwaysAvailableIndex, ix.glyphSupplementIndex, ix.wikiBlueprintIndex, ix.wikiResearchIndex, ix.relicStateIndex, ix.wikiResourceIndex, ix.wikiPageAcquisitionIndex, ix.wikiAcquisitionStatusIndex, ix.exaltedWeaponIndex, ix.exportComponentIndex)
    const rows = (result?.sources || []).filter((row) => row.type !== 'unresearched' && String(row.text || '').trim())
    assert.ok(rows.length > 0, ` has no usable row`)
  })
}

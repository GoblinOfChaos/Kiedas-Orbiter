import nodeTest from 'node:test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'
fs.writeFileSync('.duplicate-proof.log', '')
function test(name, check) {
  return nodeTest(name, () => {
    try { check(); fs.appendFileSync('.duplicate-proof.log', 'PASS ' + name + '\n') }
    catch (error) { fs.appendFileSync('.duplicate-proof.log', 'FAIL ' + name + ': ' + error.stack + '\n'); throw error }
  })
}

let data, harness
try {
  harness = await loadRealHarness({ locale: 'en' })
  data = harness.exportsBundle
} catch (error) {
  fs.appendFileSync('.duplicate-proof.log', error.stack + '\n')
  console.error('Real data setup failed:', error.stack)
  throw error
}
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const indexes = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)
function rowsFor(path, name) {
  const i = indexes
  return info.getAcquisitionInfo(path, name, drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex, i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex, i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex, i.exaltedWeaponIndex, i.exportComponentIndex).sources
}
const { discoverSubjects } = await import('../scripts/item-completeness.mjs')
const subjects = discoverSubjects(harness)
function realItem(name) {
  const found = subjects.find(item => item.name.toLowerCase() === name.toLowerCase())
  assert.ok(found, 'Real route missing: ' + name)
  return rowsFor(found.uniqueName, name)
}

for (const name of ['Thermal Sludge', 'Tepa Nodule', 'Grokdrul', 'Nistlepod', 'Mytocardia Spore', 'Gorgaricus Spore']) {
  test(name + ' keeps bounty details without the bare rewarded-by/from sentence', () => {
    const rows = realItem(name)
    const repeated = rows.filter(row => /(?:is|are) also rewarded (?:by|from) Bounties\.?$/i.test(row.text || ''))
    assert.equal(repeated.length, 0, 'first 5: ' + JSON.stringify(repeated.slice(0,5)))
    assert.ok(rows.some(row => /Bounty|Bounties/.test(row.text || row.location || '')), 'Detailed bounties must stay')
    assert.ok(rows.some(row => /containers|trees|drums|mountainous|Sacs|caves/i.test(row.text || '')), 'Distinct gathering instructions must stay')
  })
}
test('Maprico keeps its bounty source when there is no detailed bounty entry', () => {
  assert.ok(realItem('Maprico').some(row => /Maprico is also rewarded by Bounties/.test(row.text || '')))
})
test('Melee Arcane Adapter keeps prices and requirements without bare mission summaries', () => {
  const rows = realItem('Melee Arcane Adapter')
  assert.equal(rows.filter(row => /^Can be awarded from (?:Netracell|Deep Archimedea) missions\.$/.test(row.text || '')).length, 0)
  assert.ok(rows.some(row => /50,000 Standing/.test(row.text || '')))
  assert.ok(rows.some(row => /Rank 3/.test(row.text || '')))
  assert.ok(rows.some(row => /Whispers in the Walls/.test(row.text || '')))
})
test('named vendor and export price remain together', () => {
  const rows = realItem('Melee Assimilation')
  assert.ok(rows.some(row => /Listed by .*vendor/.test(row.text || '')), 'Vendor identity must stay')
  assert.ok(rows.some(row => /Price listed.*10x Emerald Talent.*10x Crimson Talent/.test(row.text || '')), 'Both prices must stay')
})

test('Archgun Arcane Adapter keeps detailed bounties and purchase requirements without a repeated summary', () => {
  const i = info.buildAllAcquisitionIndexes(data)
  const result = info.getAcquisitionInfo('/Lotus/Types/Items/MiscItems/WeaponArchGunArcaneUnlocker', 'Archgun Arcane Adapter', buildDropIndex(data), data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex, i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex, i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex, i.exaltedWeaponIndex, i.exportComponentIndex)
  const rows = result?.sources || []
  const texts = rows.map(row => String(row.text || ''))
  assert.equal(texts.some(text => /Awarded from Deepmines Bounties/i.test(text)), false, 'Repeated Awarded from Deepmines Bounties sentence remains: ' + JSON.stringify(texts.filter(text => /Awarded from Deepmines Bounties/i.test(text))))
  assert.equal(rows.filter(row => /Nokko:/.test(row.text || '')).length, 6, 'Expected all six detailed Nokko bounty rows')
  assert.ok(texts.some(text => /80 Fergolyte/i.test(text) && /Rank 3/i.test(text)), 'Nightcap price and rank must remain')
  assert.ok(texts.some(text => /20 Platinum/i.test(text)), 'Market price must remain')
})

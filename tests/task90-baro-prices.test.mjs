import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const haveRealData = fs.existsSync(path.join(DEFAULT_DATA_DIR, 'export'))
const flat = (rows) => (rows || []).flatMap((x) => (x?.sources ? flat(x.sources) : [x]))

test('Baro weapon rows show their prices; Vulkar Wraith is Baro-only', { skip: !haveRealData }, async () => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { discoverSubjects } = await import('../scripts/item-completeness.mjs')
  const { buildDropIndex } = await import('../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js')
  const ix = buildAllAcquisitionIndexes(harness.exportsBundle)
  const di = buildDropIndex(harness.exportsBundle)
  const gaps = []
  let vulkar = ''
  for (const s of discoverSubjects(harness)) {
    const r = getAcquisitionInfo(s.uniqueName, s.name, di, harness.exportsBundle.AcquisitionItems || {}, ix.recipeResultIndex, ix.marketIndex, ix.bundleIndex, ix.syndicateIndex, ix.wikiSigilIndex, ix.wikiVendorIndex, ix.wikiTennoGenIndex, ix.wikiBaroIndex, ix.exportVendorIndex, ix.alwaysAvailableIndex, ix.glyphSupplementIndex, ix.wikiBlueprintIndex, ix.wikiResearchIndex, ix.relicStateIndex, ix.wikiResourceIndex, ix.wikiPageAcquisitionIndex, ix.wikiAcquisitionStatusIndex, ix.exaltedWeaponIndex, ix.exportComponentIndex)
    const texts = flat(r.sources).map((x) => String(x?.text || ''))
    if (texts.some((t) => /Tenno Relay for and\b/.test(t))) gaps.push(s.name)
    if (s.name === 'Vulkar Wraith') vulkar = texts.join(' | ')
  }
  assert.deepEqual(gaps, [], `Baro rows still missing prices: `)
  assert.match(vulkar, /300,000 Credits and 450 Ducats/)
  assert.doesNotMatch(vulkar, /Invasion/)
})

test('Gorgon Wraith no longer claims Invasions (old Razorback alert is hidden as retired content)', { skip: !haveRealData }, async () => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { discoverSubjects } = await import('../scripts/item-completeness.mjs')
  const { buildDropIndex } = await import('../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js')
  const ix = buildAllAcquisitionIndexes(harness.exportsBundle)
  const di = buildDropIndex(harness.exportsBundle)
  const s = discoverSubjects(harness).find((x) => x.name === 'Gorgon Wraith')
  const r = getAcquisitionInfo(s.uniqueName, s.name, di, harness.exportsBundle.AcquisitionItems || {}, ix.recipeResultIndex, ix.marketIndex, ix.bundleIndex, ix.syndicateIndex, ix.wikiSigilIndex, ix.wikiVendorIndex, ix.wikiTennoGenIndex, ix.wikiBaroIndex, ix.exportVendorIndex, ix.alwaysAvailableIndex, ix.glyphSupplementIndex, ix.wikiBlueprintIndex, ix.wikiResearchIndex, ix.relicStateIndex, ix.wikiResourceIndex, ix.wikiPageAcquisitionIndex, ix.wikiAcquisitionStatusIndex, ix.exaltedWeaponIndex, ix.exportComponentIndex)
  const text = flat(r.sources).map((x) => String(x?.text || '')).join(' | ')
  assert.match(text, /can be traded/)
  assert.doesNotMatch(text, /Invasion/)
})

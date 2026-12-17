import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const { discoverSubjects } = await import('../scripts/item-completeness.mjs')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)
const subjects = discoverSubjects(harness)

test('no item panel line starts "Found at" in front of a whole sentence', () => {
  const bad = []
  for (const item of subjects) {
    const r = info.getAcquisitionInfo(
      item.uniqueName, item.name, drops, data.AcquisitionOverrides,
      i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
      i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
      i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
      i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
      i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
      i.exaltedWeaponIndex, i.exportComponentIndex,
    )
    for (const s of r.sources) {
      if (/^Found at (?:To|Players?|The|It|You|Instead|Back) /.test(String(s.text || ''))) bad.push(item.name + ': ' + String(s.text).slice(0, 80))
    }
  }
  assert.deepEqual(bad.slice(0, 10), [], 'Sentence wrongly prefixed: ' + bad.length)
})

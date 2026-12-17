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

function rows(path, name) {
  return info.getAcquisitionInfo(
    path, name, drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
    i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
    i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex, i.exportComponentIndex,
  ).sources.map((s) => String(s.text || ''))
}

for (const name of ['Quellor', 'Pennant']) {
  test(name + ' shows the Empyrean places and no unsupported Galleon Commander line', () => {
    const found = subjects.filter((item) => item.name.toLowerCase() === name.toLowerCase())
    assert.ok(found.length > 0, 'Missing item: ' + name)
    const texts = found.flatMap((item) => rows(item.uniqueName, name))
    assert.equal(texts.some((t) => /Galleon Commander/i.test(t)), false, 'Galleon Commander still shown: ' + JSON.stringify(texts.filter((t) => /Galleon/i.test(t)).slice(0, 3)))
    assert.ok(texts.some((t) => /Kasio's Rest/.test(t) && /Flexa/.test(t) && /Korms Belt/.test(t)), 'Missing the Empyrean places: ' + JSON.stringify(texts.slice(0, 5)))
    assert.ok(texts.some((t) => /Pyr Captain/.test(t)), 'Missing Pyr Captain')
  })
}

// TASK-166: four Orb Vallis resources were told they drop from the Exploiter Orb / Profit-Taker; no wiki or game table says so.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

function lines(path, name) {
  const r = info.getAcquisitionInfo(
    path, name, drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
    i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
    i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex, i.exportComponentIndex,
  )
  return r.sources.map((s) => String(s.text || ''))
}

for (const [path, name] of [
  ['/Lotus/Types/Items/MiscItems/Travoride', 'Travoride'],
  ['/Lotus/Types/Items/MiscItems/Axidite', 'Axidite'],
  ['/Lotus/Types/Items/MiscItems/Hesperon', 'Hesperon'],
  ['/Lotus/Types/Items/MiscItems/Venerol', 'Venerol'],
]) {
  test(name + ' is not said to drop from Profit-Taker or the Exploiter', () => {
    const t = lines(path, name)
    assert.ok(t.length > 0, 'no lines at all')
    assert.ok(!t.some((x) => /Profit-Taker|Exploiter/i.test(x)), JSON.stringify(t))
  })
}

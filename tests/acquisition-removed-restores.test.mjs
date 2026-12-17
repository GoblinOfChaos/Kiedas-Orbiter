// TASK-166: Health Restore (Small) and Shield Restore (Small) are no longer sold; the page must not show Market prices.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

for (const [name, path] of [['Health Restore (Small)', '/Lotus/Types/Restoratives/SelfHealSmall'], ['Shield Restore (Small)', '/Lotus/Types/Restoratives/SelfShieldHeal']]) {
  test(name + ' is not shown as a Market purchase', () => {
    const r = info.getAcquisitionInfo(
      path, name, drops, data.AcquisitionOverrides,
      i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
      i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
      i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
      i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
      i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
      i.exaltedWeaponIndex, i.exportComponentIndex,
    )
    const t = r.sources.map((s) => String(s.text || ''))
    assert.ok(!t.some((x) => /250,000|500 Credits/.test(x)), JSON.stringify(t))
    assert.ok(t.some((x) => /no longer available/i.test(x)), JSON.stringify(t))
  })
}

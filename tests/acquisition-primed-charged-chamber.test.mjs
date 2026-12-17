// TASK-166: Primed Chamber (rare, sold by Baro) and Primed Charged Chamber (legendary) are two different mods in the game.
// The second one must not show Baro's price.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

function texts(path, name) {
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

test('Primed Charged Chamber is not sold by Baro', () => {
  const t = texts('/Lotus/Upgrades/Mods/Rifle/Expert/SniperReloadDamageModExpert', 'Primed Charged Chamber')
  assert.ok(!t.some((x) => /Baro|Ducats/i.test(x)), JSON.stringify(t))
})

test('Primed Chamber is still sold by Baro', () => {
  const t = texts('/Lotus/Upgrades/Mods/Rifle/EventSniperReloadDamageMod', 'Primed Chamber')
  assert.ok(t.some((x) => /Baro/i.test(x)), JSON.stringify(t))
})

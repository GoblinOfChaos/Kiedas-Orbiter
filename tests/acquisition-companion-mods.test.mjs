// TASK-166: seven mods were all labelled "Cephalon Simaris" and "Included with Companion/Sentinel", which the wiki contradicts
// (Cull the Weak: Master Teasonai; Neutralize: comes with a Chesa Kubrow; Cold Snap, Energy Field, Afterburner: Archwing augments;
// Prey of Dynar: Red Veil / Steel Meridian; Repair Kit: drone drop).
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

const items = [
  ['Afterburner', '/Lotus/Powersuits/Archwing/DemolitionJetPack/ExhaustTrailAugmentCard'],
  ['Energy Field', '/Lotus/Powersuits/Archwing/StandardJetPack/FireShieldAugmentCard'],
  ['Cold Snap', '/Lotus/Powersuits/Archwing/StealthJetPack/GravInstabilityAugmentCard'],
  ['Prey of Dynar', '/Lotus/Powersuits/Werewolf/WerewolfShroudAugmentCard'],
  ['Neutralize', '/Lotus/Types/Friendly/Pets/KubrowPetPrecepts/KubrowDisarmPrecept'],
  ['Cull the Weak', '/Lotus/Upgrades/Mods/Sentinel/Kubrow/BeastWeapon/BeastCullTheWeakMod'],
  ['Repair Kit', '/Lotus/Upgrades/Mods/Sentinel/SentinelRepairKitMod'],
]
for (const [name, path] of items) {
  test(name + ' is not labelled as a Simaris or companion item', () => {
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
    assert.ok(!t.some((x) => /Simaris|Included with (Companion|Sentinel)/i.test(x)), JSON.stringify(t))
  })
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

const cases = [
  ['Serration', '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod', /Teacher/],
  ['Fury', '/Lotus/Upgrades/Mods/Melee/WeaponFireRateMod', /Teacher/],
  ['Hornet Strike', '/Lotus/Upgrades/Mods/Pistol/WeaponDamageAmountMod', /Teacher/],
  ['Pressure Point', '/Lotus/Upgrades/Mods/Melee/WeaponMeleeDamageMod', /Teacher/],
  ['Heated Charge', '/Lotus/Upgrades/Mods/Pistol/WeaponFireDamageMod', /Teacher/],
  ['Cryo Rounds', '/Lotus/Upgrades/Mods/Rifle/WeaponFreezeDamageMod', /Teacher/],
  ['Streamline', '/Lotus/Upgrades/Mods/Warframe/AvatarAbilityEfficiencyMod', /Mars Junction/],
]
for (const [name, path, re] of cases) {
  test(name + ' shows its quest or junction reward', () => {
    const r = info.getAcquisitionInfo(
      path, name, drops, data.AcquisitionOverrides,
      i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
      i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
      i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
      i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
      i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
      i.exaltedWeaponIndex, i.exportComponentIndex,
    )
    const texts = r.sources.map((s) => String(s.text || ''))
    assert.ok(texts.some((t) => re.test(t)), 'Missing route ' + re + ' in ' + JSON.stringify(texts.slice(0, 4)))
  })
}

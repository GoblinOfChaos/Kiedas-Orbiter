import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const items = [
  ['/Lotus/Upgrades/Mods/Warframe/Expert/AvatarShieldRechargeRateModExpert', 'Primed Fast Deflection'],
  ['/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponCritChanceModExpert', 'Primed Blunderbuss'],
  ['/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingWeaponElectricityDamageModExpert', 'Primed Electrified Barrel'],
  ['/Lotus/Upgrades/Mods/Syndicate/BallisticaMod', 'Soaring Truth'],
  ['/Lotus/Weapons/CrewShip/CrewShipInnateDamageRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/CrewShipInnateFireRateRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/ElectricTether/ElectricTetherInnateDamageRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/Laser/Beam/RailJackBeamInnateDamageRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/Laser/Blaster/BlasterInnateDamageRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/Laser/Blaster/BlasterShotgunInnateDamageRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/Laser/PulseLaser/PulseLaserInnateDamageRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/MassDriver/AutoCannon/AutoCannonInnateDamageRandomMod', 'Unfused Artifact'],
  ['/Lotus/Weapons/CrewShip/ShrapnelShotgun/ShrapnelShotgunInnateDamageRandomMod', 'Unfused Artifact'],
]

test('the thirteen catalog items show their availability', async () => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildDropIndex } = await import('../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js')
  const indexes = buildAllAcquisitionIndexes(harness.exportsBundle)
  const drops = buildDropIndex(harness.exportsBundle)
  const overrides = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/acquisition_overrides.json', 'utf8'))
  for (const [id, name] of items) {
    const result = getAcquisitionInfo(id, name, drops, overrides,
      indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
      indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
      indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
      indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
      indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
      indexes.exaltedWeaponIndex, indexes.exportComponentIndex)
    const rows = (result.sources || []).flatMap((row) => row.sources || [row])
    assert.ok(rows.some((row) => /^Not currently obtainable\b/i.test(row.text || '')), `${id}: missing availability`)
    assert.ok(rows.every((row) => row.type !== 'unresearched'), `${id}: still unresearched`)
  }
})

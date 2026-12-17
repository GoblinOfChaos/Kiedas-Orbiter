import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cosmeticType, isCosmeticCustomsEntry } from '../src/lib/cosmeticType.js'

const families = new Set(['excalibur', 'rhino', 'ivara', 'dagath', 'umbra'])

test('earlier cosmeticType rules are unchanged', () => {
  assert.equal(
    cosmeticType('/Lotus/Upgrades/Skins/Weapons/Rifle/SomeRifleSkin', '', 'Skin', families),
    'Primary',
  )
  assert.equal(
    cosmeticType('/Lotus/Upgrades/Skins/Armor/SomeArmorPiece', '', 'Skin', families),
    'Armor',
  )
  assert.equal(
    cosmeticType('/Lotus/Upgrades/Skins/Excalibur/AnimationSets/ExcaliburNoble', '', 'Skin', families),
    'Animation',
  )
})

test('newly mapped cosmetic folders classify under existing tabs', () => {
  const cases = [
    ['/Lotus/Upgrades/Skins/SteamWorkshop/DaggerCrubbakSkin', '/Lotus/Interface/Icons/Store/Weapon/Dagger/DaggerCrubbak.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/HeavyBladeArashiSkin', '/Lotus/Interface/Icons/Store/Weapon/HeavyBlade/HeavyBladeArashi.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/HammerAxonnakSkin', '/Lotus/Interface/Icons/Store/Weapon/Hammer/HammerAxonnak.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/NikanaKhatuunSkin', '/Lotus/Interface/Icons/Store/Weapon/Katana/NikanaKhatuun.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/LongswordAritSkin', '/Lotus/Interface/Icons/Store/Weapon/Sword/LongswordArit.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/PolearmAphriaSkin', '/Lotus/Interface/Icons/Store/Weapon/Polearm/PolearmAphria.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/RapierArashiSkin', '/Lotus/Interface/Icons/Store/Weapon/Rapier/RapierArashi.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/EklypsaStaffSkin', '/Lotus/Interface/Icons/Store/Weapon/Staff/EklypsaStaff.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/TonfaBagethSkin', '/Lotus/Interface/Icons/Store/Weapon/Tonfa/TonfaBageth.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/TwoHandedNikanaArashiSkin', '/Lotus/Interface/Icons/Store/Weapon/TwoHandedKatana/TwoHandedNikanaArashi.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/WhipWuushSkin', '/Lotus/Interface/Icons/Store/Weapon/Whip/WhipWuush.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/Polearm/PolearmOsirisSkin', '/Lotus/Interface/Icons/Store/Weapon/Polearm/PolearmOsiris.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/Katana/NikanaUngulataSkin', '/Lotus/Interface/Icons/Store/Weapon/Katana/NikanaUngulata.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/Tennogen/LongswordEzrielSkin', '/Lotus/Interface/Icons/Store/Weapon/Sword/LongswordEzriel.png', 'Melee'],
    ['/Lotus/Upgrades/Skins/Tennogen/SybarisOverloadSkin', '/Lotus/Interface/Icons/Store/Weapon/Sybaris/SybarisOverload.png', 'Primary'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/OpticorMithraSkin', '/Lotus/Interface/Icons/Store/Weapon/Opticor/OpticorMithra.png', 'Primary'],
    ['/Lotus/Upgrades/Skins/Arrows/CattarilArrowSkin', '/Lotus/Interface/Icons/Store/Weapons/ArrowSkins/CattarilArrow.png', 'Primary'],
    ['/Lotus/Upgrades/Skins/VoidTrader/KiTeerArrowSkin', '/Lotus/Interface/Icons/Store/Weapons/ArrowSkins/KiTeerArrow.png', 'Primary'],
    ['/Lotus/Upgrades/Skins/ValentinesDay/ErosArrowSkin', '/Lotus/Interface/Icons/Store/Weapons/ArrowSkins/ErosArrow.png', 'Primary'],
    ['/Lotus/Upgrades/Skins/Deluxe/IvaraSkathiArtemisBowSkin', '/Lotus/Interface/Icons/Store/Weapons/ExaltedWeapons/IvaraSkathiArtemisBow.png', 'Primary'],
    ['/Lotus/Upgrades/Skins/Promo/ExcaliburJadeSkin', '/Lotus/Interface/Icons/Store/Cosmetics/WarframeSkins/ExcaliburJade.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/Promo/ExcaliburJadeHelmet', '/Lotus/Interface/Icons/Store/Cosmetics/Helmets/ExcaliburJadeHelmet.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/Sony/ExcaliburObsidian', '/Lotus/Interface/Icons/Store/Cosmetics/WarframeSkins/ExcaliburObsidian.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/SteamEsteem/ExcaliburOnyxHelmet', '/Lotus/Interface/Icons/Store/Cosmetics/Helmets/ExcaliburOnyxHelmet.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/Festivities/DullahanMask', '/Lotus/Interface/Icons/Store/Cosmetics/Helmets/DullahanMask.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/Ostron/ExcaliburMask', '/Lotus/Interface/Icons/Store/Cosmetics/Face/ExcaliburMask.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/Events/SaturnSixMask', '/Lotus/Interface/Icons/Store/Masks/Theme/SaturnSixMask.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/Halloween/KayotaDayOfTheDeadMask', '/Lotus/Interface/Icons/Store/Cosmetics/Face/KayotaMask.png', 'Warframe'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/GarasuOculus', '/Lotus/Interface/Icons/Store/Cosmetics/Eyepieces/GarasuOculus.png', 'Operator'],
    ['/Lotus/Upgrades/Skins/SteamWorkshop/LumisEarpiece', '/Lotus/Interface/Icons/Store/Cosmetics/Earpieces/LumisEarpiece.png', 'Operator'],
    ['/Lotus/Upgrades/Skins/Mustache/TheGentleman', '/Lotus/Interface/Icons/Store/Cosmetics/Mustaches/TheGentleman.png', 'Operator'],
    ['/Lotus/Upgrades/Skins/Promo/AquaHeartEmblem', '/Lotus/Interface/Icons/Store/Cosmetics/Emblems/AquaHeartEmblem.png', 'Emblem'],
    ['/Lotus/Upgrades/Skins/Halloween/DagathEmblem', '/Lotus/Interface/Icons/Store/Cosmetics/Emblems/DagathEmblem.png', 'Emblem'],
    ['/Lotus/Upgrades/Skins/Dax/TauDaxGrattlerSkin', '/Lotus/Interface/Icons/Store/HeavyWeapons/Skins/TauDaxGrattler.png', 'Archwing'],
  ]
  for (const [uniqueName, icon, expected] of cases) {
    assert.equal(cosmeticType(uniqueName, icon, 'Skin', families), expected, `${uniqueName} (${icon})`)
  }
})

test('real ExportCustoms data has fewer than 60 Other items after mapping', () => {
  const dataDir = process.env.PREVIEW_DATA_DIR
  assert.ok(dataDir, 'PREVIEW_DATA_DIR must be set')
  const exportPath = path.join(dataDir, 'export', 'combined_export_cache.json')
  const exportData = JSON.parse(fs.readFileSync(exportPath, 'utf8'))

  const warframeFamilies = new Set()
  for (const [uniqueName, entry] of Object.entries(exportData?.ExportWarframes || {})) {
    if (entry?.productCategory !== 'Suits') continue
    const match = /^\/Lotus\/Powersuits\/([^/]+)\//.exec(uniqueName)
    if (match) warframeFamilies.add(match[1].toLowerCase())
    const displayName = exportData?.dict?.[entry?.name] || entry?.name || ''
    for (const word of displayName.split(/[^A-Za-z0-9]+/)) {
      if (word && word.toLowerCase() !== 'prime') warframeFamilies.add(word.toLowerCase())
    }
  }

  const otherItems = []
  for (const [uniqueName, entry] of Object.entries(exportData?.ExportCustoms || {})) {
    if (!isCosmeticCustomsEntry(uniqueName)) continue
    const kind = /\/Upgrades\/Skins\/Sigils\//i.test(uniqueName) ? 'Sigil' : 'Skin'
    const type = cosmeticType(uniqueName, entry?.icon, kind, warframeFamilies)
    if (type === 'Other') {
      otherItems.push(`${uniqueName} [${entry?.icon || ''}]`)
    }
  }

  assert.ok(
    otherItems.length < 60,
    `Expected < 60 Other items, got ${otherItems.length}. First 5: ${JSON.stringify(otherItems.slice(0, 5))}`,
  )
})

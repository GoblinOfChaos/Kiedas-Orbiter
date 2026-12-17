import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// TASK-153: items that lost their only (junk) text now have a sourced route from the saved wiki.
const routes = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src-tauri/data/assets/data/verified-routes.json'), 'utf8'))
const KINDS = new Set(['vendor', 'reward', 'market', 'event', 'drop', 'quest', 'crafting', 'not_obtainable'])
const ITEMS = [
  ["/Lotus/Upgrades/Skins/Effects/EphemeraGaraPrime", "Catena Prime Ephemera"],
  ["/Lotus/Upgrades/Skins/Hammer/SpragHammerSkin", "Renok Hammer Skin"],
  ["/Lotus/Upgrades/Skins/Harlequin/MirageDeluxeSkin", "Mirage Oneiro Skin"],
  ["/Lotus/Upgrades/Skins/Miscellaneous/HuntsmanSoma", "Soma Huntsman Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Seasonal/TennobaumCycronSkin", "Cycron Solstice Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Seasonal/TennobaumDualKeresSkin", "Dual Keres Solstice Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Seasonal/TennobaumFulminSkin", "Fulmin Solstice Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Seasonal/TennobaumGramSkin", "Gram Solstice Skin"],
  ["/Lotus/Upgrades/Skins/Rhino/RhinoDeluxeV2Skin", "Rhino Deathwatch Skin"],
  ["/Lotus/Upgrades/Skins/Rhino/RhinoDeluxeV2Wings", "Rhino Deathwatch Wings"],
  ["/Lotus/Upgrades/Skins/Sigils/BansheeDeluxeSigil", "Banshee Soprana Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/DotD2016Sigil", "Day of the Dead Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/HolidaySigilSnowflake", "Festive Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/HolidaySigilXmas2014A", "Wreath Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/HolidaySigilXmas2014B", "Nistlebrush Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/HolidaySigilXmas2014C", "Tolling Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/HolidaySigilXmas2014D", "Evergreen Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/TwitchNecraloidSigil", "Necraloid Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/TwitchProminenceSigil", "Prominence Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/TwitchPromo2021Sigil", "Verv Sigil"],
  ["/Lotus/Upgrades/Skins/SummerSolstice/SummerSolsticeGrakata", "Grakata Towsun Skin"],
  ["/Lotus/Upgrades/Skins/Umbra/UmbraDaxGlaive", "Orvius Dax Skin"],
  ["/Lotus/Upgrades/Skins/WinterSolstice/SolsticeCorinthSkin", "Corinth Solstice Skin"],
  ["/Lotus/Upgrades/Skins/WinterSolstice/SolsticeGalatineSkin", "Galatine Solstice Skin"],
  ["/Lotus/Upgrades/Skins/WinterSolstice/SolsticeGaundaoSkin", "Guandao Solstice Skin"],
  ["/Lotus/Upgrades/Skins/WinterSolstice/SolsticeIgnisSkin", "Ignis Solstice Skin"],
  ["/Lotus/Upgrades/Skins/WinterSolstice/SolsticeLenzSkin", "Lenz Solstice Skin"],
  ["/Lotus/Upgrades/Skins/WinterSolstice/SolsticeTatsuSkin", "Tatsu Solstice Skin"],
  ["/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol", "Prisma Burst Laser"],
  ["/Lotus/Weapons/Sentients/SentOctaMiniGun/SentOctaMiniGun", "Haalvu"],
  ["/Lotus/Upgrades/Skins/Promo/Microsoft/JadeLatron", "Latron Jade Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Microsoft/JadeKama", "Kama Jade Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Microsoft/JadeDualHeatSwords", "Dual Heat Swords Jade Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Microsoft/JadeFragor", "Fragor Jade Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Microsoft/JadeHeatDagger", "Heat Dagger Jade Skin"],
  ["/Lotus/Upgrades/Skins/Promo/Microsoft/JadeHeatSword", "Heat Sword Jade Skin"],
  ["/Lotus/Upgrades/Skins/Sony/ObsidianMagnus", "Magnus Obsidian Skin"],
  ["/Lotus/Upgrades/Skins/Sony/ObsidianTwinVipers", "Twin Vipers Obsidian Skin"],
  ["/Lotus/Types/Game/KubrowPet/Patterns/KubrowPetPatternA", "Striped Fur Pattern"],
  ["/Lotus/Types/Game/KubrowPet/Patterns/KubrowPetPatternB", "Patchy Fur Pattern"],
  ["/Lotus/Types/Game/KubrowPet/Patterns/KubrowPetPatternC", "Hound Fur Pattern"],
  ["/Lotus/Types/Game/KubrowPet/Patterns/KubrowPetPatternD", "Domino Fur Pattern"],
  ["/Lotus/Types/Game/KubrowPet/Patterns/KubrowPetPatternE", "Merle Fur Pattern"],
  ["/Lotus/Types/Game/KubrowPet/Patterns/KubrowPetPatternF", "Lotus Fur Pattern"],
  ["/Lotus/Upgrades/Skins/Sigils/MasteryStoneSigil", "Mastery Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/FounderSigilDisciple", "Disciple Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/FounderSigilHunter", "Hunter Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/FounderSigilMaster", "Master Sigil"],
  ["/Lotus/Upgrades/Skins/Sigils/FounderSigilGrandMaster", "Grand Master Sigil"],
]

test('TASK-153: the 49 researched items each have one sourced route', () => {
  const failures = []
  for (const [uniqueName, name] of ITEMS) {
    const entry = routes[uniqueName]
    const route = entry?.routes?.[0]
    if (!entry || entry.name !== name || entry.routes.length !== 1) { failures.push({ name, why: 'entry' }); continue }
    if (!KINDS.has(route.kind) || !String(route.text || '').trim() || !String(route.source?.quote || '').trim() || !String(route.source?.url || '').startsWith('https://wiki.warframe.com/w/')) failures.push({ name, why: 'route' })
  }
  assert.equal(ITEMS.length, 49)
  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)))
})

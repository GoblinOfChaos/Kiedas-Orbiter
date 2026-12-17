// The Cosmetics screen's rules for which items it lists and on which tab.
// Shared so the screen and the data updater place items the same way.
import { baseAppearanceSet, cosmeticType, isCosmeticCustomsEntry } from './cosmeticType'
import { buildGlyphItems } from './glyphItems'
import { buildFlavourExtraItems } from './flavourExtraGroups'
import { buildHonoriaItems } from './honoriaItems'
import { buildCapturaItems } from './capturaItems'

const normalize = (uniqueName) => typeof uniqueName === 'string' ? uniqueName.replaceAll('/StoreItems/', '/').toLowerCase() : uniqueName
const isSigil = (uniqueName) => /\/Upgrades\/Skins\/Sigils\//i.test(uniqueName || '')
// Export name is "Alabaster Skin"; the wiki's name for this skin is the one below.
const COSMETIC_NAME_OVERRIDES = {
  '/Lotus/Upgrades/Skins/Excalibur/ExcaliburPrimeAlabasterSkin': 'Excalibur Alabaster Skin',
}
// Items DE has removed and that cannot be obtained (wiki: released by mistake,
// retrieved by DE in hotfix 11.0.1). Hidden from the list.
// Prisma Vor Sigil (owner's order 2026-12-01): the game's item text says Baro
// Ki'Teer, but no wiki page, Baro stock table or sale has ever listed it.
const OMITTED_COSMETICS = new Set([
  '/Lotus/Upgrades/Skins/Excalibur/ExcaliburPrimeAlabasterSkin',
  '/Lotus/Upgrades/Skins/Sigils/VorDuviriSigil',
])

// DE mostly files a Warframe's skins under /Upgrades/Skins/<FamilyCodename>/,
// the same internal family segment that appears in that Warframe's own
// uniqueName under /Lotus/Powersuits/<FamilyCodename>/... (e.g. Lavos is
// "Alchemist", Wisp is "Wisp", Equinox is "YinYang") - but a few (Hydroid,
// Excalibur Umbra, ...) instead get a Skins/ folder matching their real
// display name ("Hydroid", "Umbra") rather than the internal codename
// ("Pirate", "Excalibur"). Combining both the codename segment and every
// non-"Prime" word of the resolved display name (via exportData.dict, same
// resolution acquisitionInfo.js/buildExaltedWeaponIndex uses) from
// ExportWarframes.json (productCategory === 'Suits', which excludes
// Archwings/Necramechs living in the same table) covers both. This stays
// correct as DE adds new Warframes, instead of needing another
// hand-maintained list patched every time a non-Warframe folder slips through.
function buildWarframeFamilies(exportData) {
  const dict = exportData?.dict || {}
  const families = new Set()
  for (const [uniqueName, entry] of Object.entries(exportData?.ExportWarframes || {})) {
    if (entry?.productCategory !== 'Suits') continue
    const match = /^\/Lotus\/Powersuits\/([^/]+)\//.exec(uniqueName)
    if (match) families.add(match[1].toLowerCase())
    const displayName = dict[entry?.name] || entry?.name || ''
    for (const word of displayName.split(/[^A-Za-z0-9]+/)) {
      if (word && word.toLowerCase() !== 'prime') families.add(word.toLowerCase())
    }
  }
  return families
}

// cosmeticType lives in src/lib/cosmeticType.js (Operator, Emblem, weapon-
// slot, Warframe-family including legacy Skins/ folder remaps).

// A handful of Warframe Animation Set folders use a legacy internal codename
// that matches neither the Warframe's current Powersuits folder nor its
// display name (the same class of mismatch buildWarframeFamilies already
// handles for regular skins, just one level deeper here). Verified directly
// against the export data + dict (not guessed from the name): Anima ->
// Equinox, Asp -> Saryn, Decree -> Banshee. The other 62 of 66 Animation Set
// folders match the Warframe's real current codename/display-name words
// with no override needed.
const ANIMATION_FOLDER_FAMILY_OVERRIDES = { anima: 'equinox', asp: 'saryn', decree: 'banshee' }

// Per wiki.warframe.com/w/Animation_Set: "Each Warframe has two of their own
// animation sets unlocked by default, Agile and Noble" - free with the frame,
// no separate purchase. DE's export data confirms this: every Animation Set
// entry carries `alwaysAvailable: true` plus a paired `requirement` token
// that never appears anywhere in the raw inventory (see acquisitionInfo.js's
// buildAlwaysAvailableIndex comment - this is NOT the same as the emote case,
// where alwaysAvailable alone means free-for-everyone). Since a purchased
// cross-Warframe animation license already shows up correctly via the normal
// owned-items scan (DE files it under productCategory "WeaponSkins", the
// same bucket a regular skin purchase uses), the only real gap is this
// default-per-frame case: true whenever the player owns a Warframe in the
// matching family, independent of anything in the raw inventory buckets.
function buildOwnedWarframeFamilies(rawInventory, exportData) {
  const dict = exportData?.dict || {}
  const warframesByUniqueName = exportData?.ExportWarframes || {}
  const ownedFolders = new Set()
  for (const suit of rawInventory?.Suits || []) {
    const match = /^\/Lotus\/Powersuits\/([^/]+)\//.exec(suit?.ItemType || '')
    if (match) ownedFolders.add(match[1].toLowerCase())
  }
  const families = new Set()
  for (const [uniqueName, entry] of Object.entries(warframesByUniqueName)) {
    if (entry?.productCategory !== 'Suits') continue
    const match = /^\/Lotus\/Powersuits\/([^/]+)\//.exec(uniqueName)
    if (!match || !ownedFolders.has(match[1].toLowerCase())) continue
    families.add(match[1].toLowerCase())
    const displayName = dict[entry?.name] || entry?.name || ''
    for (const word of displayName.split(/[^A-Za-z0-9]+/)) {
      if (word && word.toLowerCase() !== 'prime') families.add(word.toLowerCase())
    }
  }
  return families
}

function ownedUniqueNames(rawInventory) {
  const owned = new Set()
  for (const bucket of ['WeaponSkins', 'FlavourItems', 'MiscItems', 'ShipDecorations']) {
    for (const entry of rawInventory?.[bucket] || []) {
      const key = normalize(entry?.ItemType)
      if (key) owned.add(key)
    }
  }
  return owned
}


export { normalize, isSigil, ownedUniqueNames, buildWarframeFamilies }

/**
 * Every item the Cosmetics screen lists, each with its tab (type).
 * imageFor(entry, uniqueName) and fallbackImageFor(uniqueName) supply pictures.
 */
export function buildCosmeticsItems({ exportData, rawInventory, owned = ownedUniqueNames(rawInventory), honoriaData, capturaData, imageFor = () => null, fallbackImageFor = () => null }) {
    const customs = exportData?.ExportCustoms
    const dict = exportData?.dict || {}
    const warframeFamilies = buildWarframeFamilies(exportData)
    const ownedWarframeFamilies = buildOwnedWarframeFamilies(rawInventory, exportData)
    const baseAppearance = baseAppearanceSet(exportData)
    const skinItems = customs && typeof customs === 'object' ? Object.entries(customs).flatMap(([uniqueName, entry]) => {
      if (!isCosmeticCustomsEntry(uniqueName) || baseAppearance.has(uniqueName)) return []
      const type = cosmeticType(uniqueName, entry?.icon, isSigil(uniqueName) ? 'Sigil' : 'Skin', warframeFamilies)
      // A purchased-for-every-Warframe animation license shows up in the raw
      // owned-items scan (DE files it as a normal WeaponSkins purchase); the
      // family-match fallback only ever catches the free default set, which
      // is usable on that one Warframe alone - so which path set `isOwned`
      // is itself the signal for "universal" vs "frame_only".
      // Default-granted skins (e.g. Amesha's default Archwing skin) carry
      // DE's own `alwaysAvailable: true` flag and never appear in the raw
      // owned-items scan - same bug class already fixed for Emotes below.
      let isOwned = owned.has(normalize(uniqueName)) || entry?.alwaysAvailable === true
      let ownershipTier = isOwned ? 'universal' : 'unowned'
      if (!isOwned && type === 'Animation') {
        const folderMatch = /\/upgrades\/skins\/([a-z0-9]+)\//i.exec(uniqueName)
        const folder = folderMatch ? folderMatch[1].toLowerCase() : null
        const familyKey = folder ? (ANIMATION_FOLDER_FAMILY_OVERRIDES[folder] || folder) : null
        if (familyKey && ownedWarframeFamilies.has(familyKey)) {
          isOwned = true
          ownershipTier = 'frame_only'
        }
      }
      // Filter unowned internal engine debug/placeholder items with no real
      // artwork to show. `codexSecret`/`excludeFromCodex` alone is NOT a
      // reliable signal for this - DE sets it on the vast majority of normal,
      // real, obtainable cosmetics (Prime armor pieces, holster stances,
      // sigils, Baro/TennoCon armor, Operator heads/hoods, every per-Warframe
      // Agile/Noble Animation Set...) simply to hide them from the in-game
      // Codex until first encountered/unlocked, not because they're internal
      // debug items. Verified against the current export: every one of the
      // ~1,315 unowned items that had a real icon/texture was ALSO flagged
      // codexSecret/excludeFromCodex, while every item genuinely lacking
      // icon+texture was flagged too - so the icon/texture check alone
      // reproduces the intended "no real artwork" filter with zero loss,
      // without also hiding ~1,315 legitimate real cosmetics.
      if (!isOwned && !entry?.icon && !entry?.texture) return []
      if (OMITTED_COSMETICS.has(uniqueName)) return []
      const kind = isSigil(uniqueName) ? 'Sigil' : 'Skin'
      const name = COSMETIC_NAME_OVERRIDES[uniqueName] || dict[entry?.name] || entry?.name
      if (!name) return []
      return [{ uniqueName, name, kind, type, owned: isOwned, ownershipTier, icon: imageFor(entry, uniqueName) }]
    }) : []
    const glyphItems = buildGlyphItems(exportData, owned, (entry, uniqueName, official) =>
      official ? imageFor(entry, uniqueName) : entry?.icon || fallbackImageFor(uniqueName))
    const flavourExtraItems = buildFlavourExtraItems(exportData, owned, (entry, uniqueName) => imageFor(entry, uniqueName))
    const resolveCosmeticIcon = imageFor
    const honoriaItems = buildHonoriaItems(exportData, owned, honoriaData, resolveCosmeticIcon)
    const capturaItems = buildCapturaItems(exportData, owned, capturaData, resolveCosmeticIcon)
    // Ship decorations (Orbiter furnishings, trophies, plushies, drawings,
    // Shawzin-playable pieces) live under a handful of ShipDecos-family
    // parentName values in ExportResources.json, not in ExportCustoms at
    // all - they were previously nowhere in the app (owned or not).
    const decorationParents = new Set([
      '/Lotus/Types/Items/ShipDecos/ShipDecoItem',
      '/Lotus/Types/Items/ShipDecos/BaseFishTrophy',
      '/Lotus/Types/Items/ShipDecos/ChildDrawingBase',
      '/Lotus/Types/Items/ShipDecos/LotusShawzinPlayableBase',
      '/Lotus/Types/Items/ShipDecos/Plushies/PlushyThumper',
      '/Lotus/Types/Items/ShipDecos/Vignettes/Enemies/ShipDecoItem',
      '/Lotus/Types/Items/ShipDecos/InstrumentDecoItem',
      '/Lotus/Types/Items/ShipDecorationLayerItem',
    ])
    const decorationItems = Object.entries(exportData?.ExportResources || {}).flatMap(([uniqueName, entry]) => {
      if (!decorationParents.has(entry?.parentName)) return []
      const isOwned = owned.has(normalize(uniqueName))
      const name = dict[entry?.name] || entry?.name
      if (!name) return []
      return [{ uniqueName, name, kind: 'Decoration', type: 'Decoration', owned: isOwned, ownershipTier: isOwned ? 'universal' : 'unowned', icon: imageFor(entry, uniqueName) }]
    })
    // Emotes are a separate export table entirely (ExportFlavour.json),
    // matching the raw ownership bucket they're granted into (FlavourItems).
    // 30 of the 143 emotes (Agree, Wave, Dance, etc.) carry DE's own
    // `alwaysAvailable: true` flag - these are granted to every account by
    // default and never appear in FlavourItems at all, so the raw-inventory
    // check alone would wrongly show them as missing.
    const emoteItems = Object.entries(exportData?.ExportFlavour || {}).flatMap(([uniqueName, entry]) => {
      if (!uniqueName.startsWith('/Lotus/Types/Items/Emotes/')) return []
      const isOwned = owned.has(normalize(uniqueName)) || entry?.alwaysAvailable === true
      const name = dict[entry?.name] || entry?.name
      if (!name) return []
      return [{ uniqueName, name, kind: 'Emote', type: 'Emote', owned: isOwned, ownershipTier: isOwned ? 'universal' : 'unowned', icon: imageFor(entry, uniqueName) }]
    })
    // The catch-all reader lists items from folders it has no group for under Other.
    // DE also publishes unlock tokens there for things another reader already shows
    // (for example Warframe animation sets), so skip those by name.
    const shownNames = new Set([...skinItems, ...glyphItems, ...honoriaItems, ...capturaItems, ...decorationItems, ...emoteItems].map((item) => String(item.name).toLowerCase()))
    const newFlavourItems = flavourExtraItems.filter((item) => item.type !== 'Other' || !shownNames.has(String(item.name).toLowerCase()))
    return [...skinItems, ...glyphItems, ...newFlavourItems, ...honoriaItems, ...capturaItems, ...decorationItems, ...emoteItems].filter((item) => !baseAppearance.has(item.uniqueName))
}

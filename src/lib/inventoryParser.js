/**
 * inventoryParser.js
 *
 * Turns the raw API response from Warframe into structured data for
 * every screen in the app.  Nothing in here touches the network or the disk;
 * all that is handled by main.rs before this file even runs.
 *
 * DATA PIPELINE (how raw bytes become UI)
 * ─────────────────────────────────────────
 * 1. main.rs:check_exports()        – downloads / refreshes JSON export files
 * 2. main.rs:load_all_exports()     – reads them from disk into one big object
 * 3. main.rs:call_api_helper()      – scans game memory for auth token, fetches inventory
 * 4. main.rs:load_cached_inventory() – reads inventory.json from disk
 * 5. MonitoringContext.jsx          – calls (2) and (3)/(4) on startup / each scan
 * 6. parseInventory(raw, exports)   – <-- YOU ARE HERE
 *    Takes the raw inventory object and the exports bundle, returns a flat
 *    structured object consumed by Inventory.jsx, Mastery.jsx, Relics.jsx, etc.
 *
 * EXPORTS FROM THIS FILE
 * ─────────────────────────────────────────
 * parseInventory(raw, exports) → structured inventory object
 *   All other functions are internal helpers.
 */
import { BLUEPRINT_SUFFIX } from './warframeUtils.js'
import { normalizeRelicEntry, relicRewardPool } from './relicEntry.js'
import { weaponTypeFromRivenType, rivenStatText, isPercentRivenStat } from './rivenStatGrade.js'
import { debug as logDebug } from './logging/logger.js'
import { isIncarnonWeapon } from './incarnonState.js'
import placeholderExceptions from '../../src-tauri/data/assets/data/placeholder-exceptions.json' with { type: 'json' }

// Members are the Incarnon Genesis tables on the saved official wiki page
// "Incarnon" (revid 2811377), resolved to DE PublicExport unique names.
const INCARNON_FAMILY_MAP = new Map(Object.entries({
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/BoarIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Shotgun/FullAutoShotgun', '/Lotus/Weapons/Tenno/Shotgun/PrimeBoar'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/BoltorIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Rifle/BoltoRifle', '/Lotus/Weapons/Syndicates/ArbitersOfHexis/LongGuns/AHBoltor', '/Lotus/Weapons/Tenno/LongGuns/PrimeBoltor/PrimeBoltor'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/BratonIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Rifle/Rifle', '/Lotus/Weapons/Tenno/Rifle/StartingRifle', '/Lotus/Weapons/Tenno/Rifle/BratonPrime', '/Lotus/Weapons/Tenno/Rifle/VIPRifle'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/BurstonIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Rifle/BurstRifle', '/Lotus/Weapons/Tenno/LongGuns/PrimeBurston/PrimeBurston'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/DeraIncarnonUnlocker': ['/Lotus/Weapons/ClanTech/Energy/EnergyRifle', '/Lotus/Weapons/ClanTech/Energy/DeraVandal'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/DreadIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Bows/StalkerBow'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/GorgonIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Rifle/HeavyRifle', '/Lotus/Weapons/Grineer/LongGuns/WraithGorgon/WraithGorgon', '/Lotus/Weapons/Grineer/LongGuns/VoidTraderGorgon/VTGorgon'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/LatronIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Rifle/SemiAutoRifle', '/Lotus/Weapons/Tenno/Rifle/LatronPrime', '/Lotus/Weapons/Tenno/LongGuns/WraithLatron/WraithLatron'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/MiterIncarnonUnlocker': ['/Lotus/Weapons/Grineer/LongGuns/GrineerSawbladeGun/SawBladeGun'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/ParisIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Bows/HuntingBow', '/Lotus/Weapons/MK1Series/MK1Paris', '/Lotus/Weapons/Tenno/Bows/PrimeHuntingBow'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/SomaIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Rifle/TennoAR', '/Lotus/Weapons/Tenno/LongGuns/PrimeSoma/PrimeSomaRifle'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/StrunIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Shotgun/Shotgun', '/Lotus/Weapons/MK1Series/MK1Strun', '/Lotus/Weapons/Tenno/LongGuns/PrimeStrun/PrimeStrunWeapon', '/Lotus/Weapons/Tenno/Shotgun/ShotgunVandal'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/SybarisIncarnonUnlocker': ['/Lotus/Weapons/Tenno/LongGuns/TnoLeverAction/TnoLeverActionRifle', '/Lotus/Weapons/Tenno/LongGuns/DexTheThird/DexTheThird', '/Lotus/Weapons/Tenno/LongGuns/PrimeSybaris/PrimeSybarisRifle'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/ToridIncarnonUnlocker': ['/Lotus/Weapons/ClanTech/Bio/BioWeapon'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/VectisIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Rifle/TennoSniperRifle', '/Lotus/Weapons/Tenno/LongGuns/PrimeVectis/PrimeVectisRifle'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/AngstrumIncarnonUnlocker': ['/Lotus/Weapons/Corpus/Pistols/CrpHandRL/CorpusHandRocketLauncher', '/Lotus/Weapons/Corpus/Pistols/CrpHandRL/PrismaAngstrum'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/AtomosIncarnonUnlocker': ['/Lotus/Weapons/Grineer/Pistols/HeatGun/GrnHeatGun'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/BallisticaIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistols/AutomaticHandCrossbow/AutoCrossBow', '/Lotus/Weapons/Tenno/Pistols/PrimeBallistica/PrimeBallistica', '/Lotus/Weapons/Syndicates/RedVeil/Pistols/RVBallistica'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/BroncoIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistol/HandShotGun', '/Lotus/Weapons/Tenno/Pistol/BroncoPrime'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/CestraIncarnonUnlocker': ['/Lotus/Weapons/Corpus/Pistols/CorpusMinigun/CorpusMinigun'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/DespairIncarnonUnlocker': ['/Lotus/Weapons/Tenno/ThrowingWeapons/StalkerKunai'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/DualToxocystIncarnonUnlocker': ['/Lotus/Weapons/Infested/Pistols/InfVomitGun/InfVomitGunWep'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/FurisIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistol/AutoPistol', '/Lotus/Weapons/MK1Series/MK1Furis'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/GammacorIncarnonUnlocker': ['/Lotus/Weapons/Syndicates/CephalonSuda/Pistols/CSDroidArray', '/Lotus/Weapons/Syndicates/CephalonSuda/Pistols/CSSynoidGammacor'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/KunaiIncarnonUnlocker': ['/Lotus/Weapons/Tenno/ThrowingWeapons/Kunai', '/Lotus/Weapons/MK1Series/MK1Kunai'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/LatoIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistol/Pistol', '/Lotus/Weapons/Tenno/Pistol/LatoPrime', '/Lotus/Weapons/Tenno/Pistol/LatoVandal'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/LexIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistol/HeavyPistol', '/Lotus/Weapons/Tenno/Pistols/PrimeLex/PrimeLex'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/SicarusIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistol/BurstPistol', '/Lotus/Weapons/Tenno/Pistols/PrimeSicarus/PrimeSicarusPistol'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/StugIncarnonUnlocker': ['/Lotus/Weapons/Grineer/Pistols/GrineerCrossbow/GrineerGooGun'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/VastoIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistol/RevolverPistol', '/Lotus/Weapons/Tenno/Pistols/PrimeVasto/PrimeVastoPistol'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Secondary/ZylokIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Pistols/ConclaveLeverPistol/ConclaveLeverPistol', '/Lotus/Weapons/Tenno/Pistols/PrimeZylok/ZylokPrimePistol'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/AckAndBruntIncarnonUnlocker': ['/Lotus/Weapons/Grineer/Melee/GrineerTylAxeAndBoar/RegorAxeShield'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/AnkuIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Scythe/ParisScythe/ParisScythe'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/BoIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Staff/Staff', '/Lotus/Weapons/MK1Series/MK1Bo', '/Lotus/Weapons/Tenno/Melee/Staff/PrimeBo/PrimeBoWeapon'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/CeramicDaggerIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Dagger/CeramicDagger'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/DestrezaIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Swords/TnoRapier/TnoRapier', '/Lotus/Weapons/Tenno/Melee/Swords/PRapier/DestrezaPrime'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/DualIchorIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Axe/DualInfestedAxesWeapon'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/FuraxIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Fist/Fist', '/Lotus/Weapons/MK1Series/MK1Furax', '/Lotus/Weapons/Tenno/Melee/Fist/FuraxWraith'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/HateIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Scythe/StalkerScytheWeapon'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/MagistarIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Maces/PaladinMace/PaladinMaceWeapon', '/Lotus/Weapons/Syndicates/NewLoka/Melee/NLMagistar'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/NamiSoloIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Swords/CutlassAndPoignard/TennoCutlass'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/ObexIncarnonUnlocker': ['/Lotus/Weapons/Corpus/Melee/KickAndPunch/KickPunchWeapon', '/Lotus/Weapons/Corpus/Melee/KickAndPunch/PrismaObex'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/OkinaIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Swords/TennoSai/TennoSais', '/Lotus/Weapons/Tenno/Melee/Swords/PrimeOkina/PrimeOkina'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/SibearIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/Hammer/IceHammer/IceHammer'],
  '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/SkanaIncarnonUnlocker': ['/Lotus/Weapons/Tenno/Melee/LongSword/LongSword', '/Lotus/Weapons/Tenno/Melee/LongSword/SkanaPrime', '/Lotus/Weapons/VoidTrader/PrismaSkana'],
}).map(([family, members]) => [family, new Set(members)]));

// ─── Riven Tag Data ───────────────────────────────────────────────────────────
//
// Per-riven-type stat bases, affix syllables, and localized label keys are
// derived at parse time from ExportUpgrades' /Lotus/Upgrades/Mods/Randomized/
// entries (see buildRivenTagInfo in parseInventory) — DE's own data, verified
// byte-identical to the riven_tags.json tables this replaces. The export's
// upgradeValues[0].value, prefixTag/suffixTag, and locTag drive the stat
// formula, the constructed riven name, and the dict-resolved localized label.
// ─── Riven Display Helpers ────────────────────────────────────────────────────
//
// RIVEN_STAT_MAP  : internal tag name → English stat label, used as the English
//                   statKey for the price model (matches English keys only) and
//                   as a last-resort display fallback. The localized display
//                   name is resolved from the game dict via the export's stat
//                   locTag (see buildRivenTagInfo below), which replaces the
//                   old per-locale hand-translated rivenStats tables.

export const RIVEN_STAT_MAP = {
  'WeaponMeleeDamageMod': 'Melee Damage',
  'WeaponCritChanceMod': 'Critical Chance',
  'WeaponCritDamageMod': 'Critical Damage',
  'WeaponSpeedMod': 'Attack Speed',
  'WeaponFireRateMod': 'Attack Speed',
  'WeaponStatusChanceMod': 'Status Chance',
  'WeaponStunChanceMod': 'Status Chance',
  'WeaponRangeMod': 'Range',
  'WeaponMeleeRangeIncMod': 'Range',
  'WeaponDamageAmountMod': 'Damage',
  'WeaponPunctureDamageMod': 'Puncture',
  'WeaponSlashDamageMod': 'Slash',
  'WeaponImpactDamageMod': 'Impact',
  'WeaponElectricityDamageMod': 'Electricity',
  'WeaponFireDamageMod': 'Heat',
  'WeaponFreezeDamageMod': 'Cold',
  'WeaponToxinDamageMod': 'Toxin',
  'WeaponRecoilReductionMod': 'Recoil',
  'WeaponReloadSpeedMod': 'Reload Speed',
  'WeaponClipMaxMod': 'Magazine Capacity',
  'WeaponAmmoMaxMod': 'Ammo Maximum',
  'WeaponCritFireRateBonusMod': 'Fire Rate',
  'WeaponChannelingDamageMod': 'Initial Combo',
  'WeaponMeleeComboDurationMod': 'Combo Duration',
  'WeaponMeleeComboChanceFromDot': 'Combo Count Chance',
  'WeaponMeleeFinisherDamageMod': 'Finisher Damage',
  'WeaponProjectileSpeedMod': 'Projectile Speed',
  'WeaponBeamDistanceMod': 'Beam Length',
  'WeaponMultishotMod': 'Multishot',
  'WeaponPunchThroughMod': 'Punch Through',
  'WeaponZoomFovMod': 'Zoom',
  'WeaponExplosionRadiusMod': 'Blast Radius',
  'InnateElectricityDamage': 'Electricity',
  'InnateFireDamage': 'Heat',
  'InnateFreezeDamage': 'Cold',
  'InnateToxinDamage': 'Toxin',
  'WeaponFireIterationsMod': 'Multishot',
  'WeaponArmorPiercingDamageMod': 'Puncture',
  'WeaponProcTimeMod': 'Status Duration',
  'WeaponPunctureDepthMod': 'Punch Through',
  'WeaponFactionDamageCorpus': 'Damage to Corpus',
  'WeaponFactionDamageGrineer': 'Damage to Grineer',
  'WeaponFactionDamageInfested': 'Damage to Infested',
  'WeaponMeleeFactionDamageCorpus': 'Damage to Corpus',
  'WeaponMeleeFactionDamageGrineer': 'Damage to Grineer',
  'WeaponMeleeFactionDamageInfested': 'Damage to Infested',
  'ComboDurationMod': 'Combo Duration',
  'SlideAttackCritChanceMod': 'Slide Crit Chance',
  'WeaponMeleeComboEfficiencyMod': 'Combo Efficiency',
  'WeaponMeleeComboInitialBonusMod': 'Initial Combo',
  'WeaponMeleeComboPointsOnHitMod': 'Combo Count',
  'WeaponMeleeComboBonusOnHitMod': 'Combo Count',
};

const WEAPON_BUCKET_BY_CATEGORY = { LongGuns: 'primary', Pistols: 'secondary', Melee: 'melee', DrifterMelee: 'melee' };
const WEAPON_BUCKET_BY_SLOT = { 1: 'primary', 0: 'secondary', 5: 'melee' };
// Kitgun grips and loaders (DE partType). They are crafting components with no
// mastery of their own (wiki: only the Chamber, LWPT_GUN_BARREL, earns mastery),
// so they belong in Components, not the Weapons tab.
const KITGUN_GRIP_LOADER_PART_TYPES = new Set(['LWPT_GUN_CLIP', 'LWPT_GUN_PRIMARY_HANDLE', 'LWPT_GUN_SECONDARY_HANDLE']);
// Amp scaffolds and braces (DE partType). Only the Prism (LWPT_AMP_OCULUS) earns
// mastery (wiki), so scaffolds and braces are components like kitgun grips.
const AMP_SCAFFOLD_BRACE_PART_TYPES = new Set(['LWPT_AMP_CORE', 'LWPT_AMP_BRACE']);
// K-Drive reactors, noses and jets (DE partType). Only the Board (LWPT_HB_DECK,
// listed under Vehicles) earns mastery (wiki), so these are components.
const KDRIVE_PART_TYPES = new Set(['LWPT_HB_ENGINE', 'LWPT_HB_FRONT', 'LWPT_HB_JET']);
const NO_MASTERY_WEAPON_RECORDS = new Set([
  '/Lotus/Weapons/Tenno/Grimoire/TnDoppelgangerGrimoire',
  '/Lotus/Weapons/Tenno/Bayonet/TnBayonetMeleeWeapon',
]);
const NON_PLAYER_WEAPON_PATH = /\/Friendly\/Pets\/|\/Types\/Items\/Deimos\/Wounded|\/Types\/Enemies\/|PvPVariant|\/Powersuits\/|\/Bayonet\//i;

// ExportResources contains both player-held resources and cosmetic/decoration
// definitions. These parent families are excluded from Inventory > Resources
// because DE identifies them as ship decorations, glyphs, projections, or
// other presentation-only items rather than consumable/resource inventory.
export const INVENTORY_RESOURCE_EXCLUDED_PARENT_NAMES = new Set([
  '/Lotus/Types/Items/ShipDecos/ShipDecoItem',
  '/Lotus/Types/Items/ShipDecos/BaseFishTrophy',
  '/Lotus/Types/Items/ShipDecos/ChildDrawingBase',
  '/Lotus/Types/Items/ShipDecos/LotusShawzinPlayableBase',
  '/Lotus/Types/Items/MiscItems/PhotoboothTileBaseEntrati',
  '/Lotus/Types/Items/MiscItems/PhotoboothTileBaseDuviri',
  '/Lotus/Types/Items/MiscItems/PhotoboothTileBaseCorpus',
  '/Lotus/Types/Items/MiscItems/PhotoboothTileBaseZariman',
  '/Lotus/Types/Items/MiscItems/PhotoboothTileBaseDate',
  '/Lotus/Types/Items/MiscItems/PhotoboothTile',
  '/Lotus/Types/Items/MiscItems/PhotoboothTileBaseSU',
  '/Lotus/Types/Items/ShipFeatureItems/ShipFeatureItem',
  '/Lotus/Types/Items/NavigationFeatureItem',
  '/Lotus/Types/Game/SongItem',
  '/Lotus/Types/Game/VoidProjectionItem',
]);

// Real player item (the wiki says it arrives in the inbox after Whispers in the Walls) that DE files
// under the ship-feature parent; the other ShipFeatureItem children stay hidden.
const INVENTORY_SHIP_FEATURE_EXCEPTION_UNIQUE_NAMES = new Set([
  '/Lotus/Types/Items/ShipFeatureItems/ArsenalMeleeFeatureItem',
]);

export const INVENTORY_RESOURCE_EXCLUDED_PRODUCT_CATEGORIES = new Set([
  'ShipDecorations', 'Glyphs', 'Emotes', 'Flavour', 'ShipFeatures',
]);

export function resourceFamilyForParent(parentName = '') {
  const parent = String(parentName).toLowerCase();
  if (parent.includes('/fish/')) return 'fish';
  if (parent.includes('/gems/')) return 'gems';
  if (parent.includes('/plants/')) return 'plants';
  if (parent.includes('/ayatan') || parent.includes('/fusiontreasures/')) return 'ayatan';
  if (parent.includes('/railjackmiscitems/')) return 'railjack';
  if (parent.includes('/incarnonadapters/')) return 'incarnon';
  if (parent.includes('/duviri/') && parent.includes('resource')) return 'duviri';
  if (parent.includes('/focuslens')) return 'focus_lens';
  if (parent.includes('/restoratives/') || parent.includes('/fishbait/')) return 'consumables';
  if (parent.includes('/keys/') || parent.includes('/quest')) return 'keys_quest';
  return 'other';
}

export const PLACEHOLDER_EXCEPTION_UNIQUE_NAMES = new Set((placeholderExceptions.items ?? []).map((item) => item.uniqueName));

export function isExcludedInventoryResourceEntry(entry, uniqueName = '') {
  if (PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(uniqueName)) return true;
  // DE gives every player-facing record a name; an empty name marks an
  // internal base type or default. Showing it would need a name made up from
  // the path, so it is not listed.
  if (entry && Object.hasOwn(entry, 'name') && !String(entry.name ?? '').trim()) return true;
  const parentName = entry?.parentName ?? '';
  if (INVENTORY_RESOURCE_EXCLUDED_PARENT_NAMES.has(parentName)
    && !INVENTORY_SHIP_FEATURE_EXCEPTION_UNIQUE_NAMES.has(uniqueName)) return true;
  if (INVENTORY_RESOURCE_EXCLUDED_PRODUCT_CATEGORIES.has(entry?.productCategory)) return true;
  if (/\/ShipDecos\/|\/Glyphs\/|\/GlyphBoxes\/|\/Emotes\//i.test(`${parentName}${uniqueName}`)) return true;
  if (/VoidProjection/i.test(`${parentName}${uniqueName}`)) return true;
  // DE's placeholder icon (Graphics/PH.png) marks an unreleased/unfinished record (e.g. the sixth
  // "Technocyte Coda Token" (Lich): the Coda has five members and this token has no art).
  if (/\/Graphics\/PH\.png$/i.test(entry?.icon ?? '')) return true;
  return false;
}

// DE sometimes exports resolver placeholders instead of player-facing items.
// They have no usable display identity and must not enter any catalog bucket.
export function isInternalCatalogPlaceholder(itemOrUniqueName) {
  const uniqueName = typeof itemOrUniqueName === 'string' ? itemOrUniqueName : itemOrUniqueName?.unique_name;
  const name = typeof itemOrUniqueName === 'object' ? itemOrUniqueName?.name : '';
  return /Lotus\*Customization/i.test(`${uniqueName || ''} ${name || ''}`)
    || /^<[^>]+>$/.test(String(name || '').trim())
    || /<[^>]+>/.test(String(name || ''));
}

const INVENTORY_DEDUPE_ORDER = [
  'warframes', 'primary', 'secondary', 'melee', 'kitguns', 'zaws', 'sentinels',
  'moas', 'hounds', 'beasts', 'archwings', 'kdrives', 'archweapons', 'necramechs', 'amps',
  'arcanes', 'consumables', 'rivens', 'parts', 'prime_parts', 'components', 'resources',
];

const canonicalInventoryUniqueName = (value = '') => value.replaceAll('/StoreItems/', '/');

function mergeInventoryQuantities(target, source, sharedPartCount = false) {
  for (const key of ['quantity', 'blueprint_quantity', 'crafted_quantity']) {
    if (!sharedPartCount && typeof source[key] === 'number') target[key] = (target[key] ?? 0) + source[key];
  }
  if (source.owned) target.owned = true;
  for (const [key, value] of Object.entries(source)) {
    if ((target[key] == null || target[key] === '') && value != null && value !== '') target[key] = value;
  }
  return target;
}

function hasCatalogVariantLeaf(uniqueName = '') {
  return /(?:Large|Medium|Mythic|CapturedInfested[A-Za-z]+)Token$/i.test(uniqueName.split('/').pop() || '') || /Fish[A-Z]?Item(?:Large|Medium)?$/i.test(uniqueName);
}

function sameCatalogIdentity(left, right) {
  return left.name && left.name === right.name &&
    (left.description || '') === (right.description || '') &&
    (left.image || '') === (right.image || '') &&
    !hasCatalogVariantLeaf(left.unique_name) && !hasCatalogVariantLeaf(right.unique_name);
}

function catalogNameSuffix(uniqueName = '') {
  const leaf = uniqueName.split('/').filter(Boolean).at(-1) || uniqueName;
  // Fish sizes keep one row per size: DE names the Small size with a plain
  // "...FishXItem" leaf, so only Large/Medium carry a size word.
  if (/Fish[A-Z]?Item(?:Large|Medium)?$/i.test(leaf)) {
    if (/ItemLarge$/i.test(leaf)) return 'Large';
    if (/ItemMedium$/i.test(leaf)) return 'Medium';
    return 'Small';
  }
  const cleaned = leaf
    .replace(/^(CapturedInfested)/i, '')
    .replace(/Token$/i, '')
    .replace(/Item(?=Large|Medium)/i, '')
    .replace(/Item$/i, '')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim();
  return cleaned || leaf;
}

export function reconcileInventoryBuckets(bucketMap) {
  const owners = new Map();
  const summaries = { duplicateUniqueNames: 0, duplicateCatalogRecords: 0, removed: {} };
  for (const bucket of INVENTORY_DEDUPE_ORDER) {
    const items = bucketMap[bucket] || [];
    for (const item of items) {
      const key = canonicalInventoryUniqueName(item.unique_name || '');
      if (!key) continue;
      const owner = owners.get(key);
      if (!owner) {
        owners.set(key, { bucket, item });
        continue;
      }
      // Parts already sum their MiscItems entries; resources/components are
      // another view of those same entries, not additional owned items.
      const sharedPartCount = owner.bucket === 'parts' && ['resources', 'components'].includes(bucket);
      mergeInventoryQuantities(owner.item, item, sharedPartCount);
      summaries.duplicateUniqueNames++;
      summaries.removed[bucket] = (summaries.removed[bucket] || 0) + 1;
    }
  }
  for (const bucket of ['parts', 'prime_parts', 'components', 'resources']) {
    bucketMap[bucket] ||= [];
    const kept = [];
    for (const item of bucketMap[bucket] || []) {
      const owner = owners.get(canonicalInventoryUniqueName(item.unique_name || ''));
      if (owner?.bucket === bucket && owner.item === item) kept.push(item);
    }
    bucketMap[bucket].splice(0, bucketMap[bucket].length, ...kept);
  }

  const named = new Map();
  for (const bucket of ['parts', 'prime_parts', 'components', 'resources']) {
    for (const item of bucketMap[bucket] || []) {
      if (!item.name) continue;
      if (!named.has(item.name)) named.set(item.name, []);
      named.get(item.name).push({ bucket, item });
    }
  }
  for (const entries of named.values()) {
    for (let index = 1; index < entries.length; index++) {
      const duplicate = entries[index];
      const prior = entries.slice(0, index).find((candidate) => sameCatalogIdentity(candidate.item, duplicate.item));
      if (!prior) continue;
      mergeInventoryQuantities(prior.item, duplicate.item);
      const list = bucketMap[duplicate.bucket];
      const position = list.indexOf(duplicate.item);
      if (position >= 0) list.splice(position, 1);
      summaries.duplicateCatalogRecords++;
      summaries.removed[duplicate.bucket] = (summaries.removed[duplicate.bucket] || 0) + 1;
    }
  }

  const remainingNames = new Map();
  for (const bucket of ['parts', 'prime_parts', 'components', 'resources']) {
    for (const item of bucketMap[bucket] || []) {
      if (!item.name) continue;
      if (!remainingNames.has(item.name)) remainingNames.set(item.name, []);
      remainingNames.get(item.name).push(item);
    }
  }
  for (const items of remainingNames.values()) {
    if (items.length < 2) continue;
    for (const item of items) item.name = `${item.name} (${catalogNameSuffix(item.unique_name)})`;
  }
  return summaries;
}

export function inventoryUniqueNameSet(items = []) {
  return new Set(items.map((item) => canonicalInventoryUniqueName(item?.unique_name || '')).filter(Boolean));
}

/**
 * Resolve a DE weapon definition to the player's primary/secondary/melee
 * bucket. productCategory is authoritative; slot is the verified DE fallback
 * when an older definition omits productCategory. Combat fields only decide
 * whether an otherwise-bucketable definition is a real player weapon when DE
 * retained an internal companion, exalted, enemy, or PvP weapon definition.
 */
export function getWeaponBucket(entry, uniqueName = '') {
  const bucket = entry?.productCategory
    ? WEAPON_BUCKET_BY_CATEGORY[entry.productCategory]
    : WEAPON_BUCKET_BY_SLOT[entry?.slot];
  if (entry?.productCategory === 'DrifterMelee') return 'melee';
  // /Bayonet/ holds both attachment definitions (masteryReq 0) and real masterable
  // Tenno weapons such as Vinquibus (LongGuns, masteryReq 14, codexSecret false):
  // DE's own masteryReq decides, not the path. The bayonet MELEE record is just that rifle's
  // alternate mode (same weapon), so it stays excluded to avoid a duplicate entry.
  const isMasterableBayonet = bucket !== 'melee' && /\/Bayonet\//i.test(uniqueName) && entry?.masteryReq > 0 && entry?.codexSecret !== true;
  if (!bucket || (NON_PLAYER_WEAPON_PATH.test(uniqueName) && !isMasterableBayonet)) return null;
  // DE's productCategory and slot must agree for a player weapon. The only record in the current
  // export where they disagree is TnDoppelgangerGrimoire (Pistols but slot 5): the Doppelganger
  // enemy's copy of Grimoire, which showed up as a second "Grimoire" in Inventory.
  const slotBucket = WEAPON_BUCKET_BY_SLOT[entry?.slot];
  if (entry?.productCategory && slotBucket && slotBucket !== bucket) return null;
  const name = String(entry?.name || '').toLowerCase();
  const isSpecial = /vandal|wraith|prisma|prime/.test(name);
  const hasCombatData = bucket === 'melee' ? entry?.damagePerShot : entry?.noise;
  if (entry?.masteryReq > 0 || hasCombatData || isSpecial) return bucket;
  return null;
}

/** Clean a dict stat label for display: drop value tokens (%|val|, |val|%,
 *  |STAT1|), HTML color tags, and the seconds glue DE appends (|val|sn).
 *  DE's raw text puts the '%' on either side of the placeholder depending on
 *  the stat, and RivenCard.jsx always appends its own '%' when rendering the
 *  value - a trailing '%' left behind here (the "|val|%" case, previously
 *  unhandled) showed up as a doubled "23% %" in the Riven popover. */
function cleanStatLabel(raw) {
  if (!raw || typeof raw !== 'string' || isLotusPath(raw)) return '';
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/%?\|(?:val|STAT\d+)\|(?:sn|s)?%?\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── Rank / XP Helpers ───────────────────────────────────────────────────────

/** Return the maximum possible rank for an item (30 for most things, 40 for
 *  special cases like Necramechs, Kuva/Tenet weapons, and Paracesis). 
 *  For mods and arcanes, looks up fusionLimit or levelStats in export data. */
function getRankLimit(un, category, EM = {}, EA = {}, EW = {}) {
  if (category === 'mods') {
    return EM[un]?.fusionLimit ?? 0;
  }
  if (category === 'arcanes') {
    return EA[un]?.levelStats?.length ? EA[un].levelStats.length - 1 : 5;
  }
  if (category === 'necramechs') return 40;
  if (un?.includes('Paracesis')) return 40;
  if (un?.includes('Kuva') || un?.includes('Tenet') || un?.includes('Coda')) return 40;
  // Check export for maxLevelCap
  const exportEntry = EW[un];
  if (exportEntry?.maxLevelCap === 40) return 40;
  return 30;
}

/**
 * Calculate the current rank of an item from its cumulative affinity (XP).
 * Warframe uses: XP to reach rank R = R² × baseXPPerRank
 *   Heavy items (Warframes, companions, vehicles): baseXPPerRank = 1000
 *   Weapons and everything else:                  baseXPPerRank = 500
 * We scan upward from rank 1 until the required XP exceeds what the item has.
 *
 * @param {number} xp        Cumulative affinity earned by this item.
 * @param {string} category  Item category string (e.g. 'warframes', 'primary').
 * @param {string} un        Unique name - used only for the Paracesis/Kuva/Tenet special case.
 * @param {number} limit     Maximum rank ceiling (30 or 40).
 * @returns {number}         Correct rank (0–40).
 */
function calculateRank(xp, category, un, limit = 30) {
  if (!xp || xp <= 0) return 0;

  // Determine the XP multiplier based on item type
  const heavyCategories = [
    'warframes', 'companions', 'necramechs', 'archwings',
    'sentinels', 'moas', 'hounds', 'beasts', 'robotics', 'plexus', 'kdrives'
  ];
  const isHeavy = heavyCategories.includes(category);

  // The XP required for a given rank is: rank² * baseXPPerRank²
  // For heavy: 1000 per rank, for weapons: 500 per rank.
  const baseXPPerRank = isHeavy ? 1000 : 500;

  // Find the highest rank where cumulative required XP is <= the item's XP
  let rank = 0;
  for (let r = 1; r <= limit; r++) {
    // Cumulative XP needed to reach this rank from unranked
    const requiredXP = r * r * baseXPPerRank;
    if (xp >= requiredXP) {
      rank = r;
    } else {
      break;
    }
  }

  return rank;
}

// ─── String / Path Helpers ────────────────────────────────────────────────────

/** Strip HTML tags and trim whitespace from a display name.  Returns '' for
 *  any value that looks like an internal path (/Lotus/...). */
function cleanName(name) {
  if (typeof name !== 'string' || !name) return '';
  if (isLotusPath(name)) return '';
  return name.replace(/<[^>]*>/g, '').trim();
}

export function isLotusPath(value) {
  return typeof value === 'string' && value.startsWith('/Lotus/');
}

/** Split a PascalCase string into space-separated words. */
function splitPascal(str) {
  return str
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim();
}

const FOLDER_OVERRIDES = {
  Alchemist: 'Lavos', AntiMatter: 'Nova', Bard: 'Octavia', Berserker: 'Valkyr',
  Brawler: 'Atlas', BrokenFrame: 'Xaku', Choir: 'Jade', ConcreteFrame: 'Qorvex',
  Cowgirl: 'Mesa', DemonFrame: 'Uriel', Devourer: 'Grendel', Dragon: 'Chroma',
  Fairy: 'Titania', Frumentarius: 'Cyte-09', Geode: 'Citrine', Glass: 'Gara',
  Harlequin: 'Mirage', Hoplite: 'Styanax', Infestation: 'Nidus', Inkblot: 'Follie',
  IronFrame: 'Hildryn', Jade: 'Nyx', Magician: 'Limbo', MonkeyKing: 'Wukong',
  Necro: 'Nekros', Ninja: 'Ash', Odalisk: 'Protea', Oraxia: 'Oraxia',
  Pacifist: 'Baruuk', Pagemaster: 'Dante', Paladin: 'Oberon', PaxDuviricus: 'Kullervo',
  Pirate: 'Hydroid', Priest: 'Harrow', Ranger: 'Ivara', Runner: 'Gauss',
  Sandman: 'Inaros', Sentient: 'Caliban', SiriusOrion: 'Sirius & Orion', Temple: 'Temple',
  Tengu: 'Zephyr', Trapper: 'Vauban', Werewolf: 'Voruna', Wraith: 'Sevagoth',
  YinYang: 'Equinox'
};


// ─── Name / Image Resolution ─────────────────────────────────────────────────

/**
 * Derive a human-readable display name from an internal asset path.
 * Used as the last-resort fallback when no export table has a localisation key.
 * Strips common suffix tokens (Suit, Blueprint, etc.) and converts PascalCase
 * to spaced words.  Also handles skin folder overrides.
 */
const BOOSTER_NAME_MAP = {
  'ResourceAmount3Day': '3 Day Resource Booster',
  'ResourceDropChance3Day': '3 Day Resource Drop Chance Booster',
  'Affinity3Day': '3 Day Affinity Booster',
  'Credit3Day': '3 Day Credit Booster',
  'ModDropChance3Day': '3 Day Mod Drop Chance Booster',
  'ResourceAmount7Day': '7 Day Resource Booster',
  'ResourceDropChance7Day': '7 Day Resource Drop Chance Booster',
  'Affinity7Day': '7 Day Affinity Booster',
  'Credit7Day': '7 Day Credit Booster',
  'ModDropChance7Day': '7 Day Mod Drop Chance Booster',
  'ResourceAmount30Day': '30 Day Resource Booster',
  'ResourceDropChance30Day': '30 Day Resource Drop Chance Booster',
  'Affinity30Day': '30 Day Affinity Booster',
  'Credit30Day': '30 Day Credit Booster',
  'ModDropChance30Day': '30 Day Mod Drop Chance Booster',
  'ResourceAmount': 'Resource Booster',
  'ResourceDropChance': 'Resource Drop Chance Booster',
  'Affinity': 'Affinity Booster',
  'Credit': 'Credit Booster',
  'ModDropChance': 'Mod Drop Chance Booster',
}

// Prime part paths end with the weapon name + part word (always English even in
// localized builds), e.g. .../WeaponParts/AfurisPrimeBarrel.  Used to separate
// prime parts from resources and to build prime-set component lists — matching
// the localized display name instead (e.g. "Afuris Prime: Lauf") would miss them.
export const PRIME_PART_PATH_RE = /Prime.*?(Barrel|Receiver|Stock|Blade|Handle|Link|Gauntlet|Head|Helmet|Disc|Grip|Boot|Chain|String|UpperLimb|LowerLimb|Carapace|Cerebrum|Systems|Chassis|Neuroptics|Guard|Hilt|Ornament|Stars|Holster|Pouch|Band|Blueprint)(Component)?$/i;

const EXTRACTOR_IMAGE_PATHS = Object.freeze({
  '/Lotus/Types/Ship/BasicResourceDrone': '/Lotus/Interface/Icons/StoreIcons/Resources/ResourceDrones/ResourceDrone.png',
  '/Lotus/Types/Ship/AdvancedResourceDrone': '/Lotus/Interface/Icons/StoreIcons/Resources/ResourceDrones/ResourceDronePrime.png',
  '/Lotus/Types/Ship/BasicUcResourceDrone': '/Lotus/Interface/Icons/StoreIcons/Resources/ResourceDrones/ResourceDroneUc.png',
  '/Lotus/Types/Ship/AdvancedUcResourceDrone': '/Lotus/Interface/Icons/StoreIcons/Resources/ResourceDrones/ResourceDroneUcPrime.png',
});

function nameFromPath(path = '') {
  const parts = path.split('/').filter(Boolean);
  const leaf = parts.at(-1) ?? path;
  const folder = parts.at(-2) ?? '';


  if (FOLDER_OVERRIDES[folder]) {
    const suffix = leaf.match(/(Prime|Vandal|Wraith|Prisma|Kuva|Tenet|Umbra)$/i)?.[0] ?? '';
    return FOLDER_OVERRIDES[folder] + (suffix ? ' ' + suffix : '');
  }

  const stripped = leaf
    .replace(/(BaseSuit|PowerSuit|PrimeName|OperatorAmp|HoverboardSuit|MotorcyclePowerSuit|KubrowPet|KavatPet|SentientPet|Pet|Suit|Blueprint)$/g, '');
  return splitPascal(stripped).trim() || leaf;
}

/**
 * Public entry point for name resolution.  Wraps the recursive internal helper
 * with a depth of 0 to prevent runaway recursion on circular references.
 * Called by: createItem, relic reward mapping, riven parsing, and most of parseInventory.
 */
export function resolveName(un, dict, locale = 'en', ...tables) {
  return _resolveNameInternal(un, dict, locale, 0, ...tables);
}

/**
 * Internal recursive resolver.  Tries each export table in order:
 *  1. Direct key match (exact uniqueName or with /StoreItems/ stripped)
 *  2. Dict localisation key lookup
 *  3. Recipe resultType follow (recurse, max depth 5)
 *  4. Dictionary direct lookup on the raw path
 *  5. /Recipes/ path leaf match
 *  6. nameFromPath() fallback
 */
function _resolveNameInternal(un, dict, locale = 'en', depth, ...tables) {
  if (!un || depth > 5) return '';
  if (un.includes('DrifterPistol')) return 'Sirocco';

  // Try direct match or normalized path (stripping /StoreItems/)
  const normalized = un.replace('/StoreItems/', '/');
  for (const tbl of tables) {
    const entry = tbl?.[un] || tbl?.[normalized];
    if (!entry) continue;
    const locKey = entry.name ?? entry.displayName ?? '';
    if (locKey) {
      if (dict[locKey]) {
        const resolved = cleanName(dict[locKey]);
        if (resolved) return resolved;
      }
      if (!isLotusPath(locKey)) {
        const cleaned = cleanName(locKey);
        if (cleaned) return cleaned;
      }
    } else if (entry.resultType) {
      // If recipe has no name, try to resolve its resultType
      let name = _resolveNameInternal(entry.resultType, dict, locale, depth + 1, ...tables);
      const bpSuffix = BLUEPRINT_SUFFIX[locale] ?? ' Blueprint';
      if (un.toLowerCase().endsWith('blueprint') && !name.toLowerCase().includes('blueprint') && !name.toLowerCase().includes(bpSuffix.trim().toLowerCase())) {
        name += bpSuffix;
      }
      return name;
    }
  }

  // Fallback: Check if the path itself is a key in the dictionary
  if (dict[un]) {
    const resolved = cleanName(dict[un]);
    if (resolved) return resolved;
  }

  // Handle Recipe paths (e.g. /Lotus/Types/Recipes/Helmets/BrawlerAltHelmetBlueprint)
  if (un.includes('/Recipes/')) {
    const leaf = un.split('/').pop().replace('Blueprint', '');
    if (FOLDER_OVERRIDES[leaf]) return FOLDER_OVERRIDES[leaf];
    // Try to find the associated item name by checking without "Blueprint"
    for (const tbl of tables) {
      if (!tbl) continue;
      const match = getSuffixIndex(tbl).get(leaf);
      if (match && tbl[match].name) return cleanName(tbl[match].name);
    }
  }

  // Check for lore/fragment names in dict (e.g. /Lotus/Language/Fragments/{leaf}[Name])
  if (un.includes('/Fragments/')) {
    const leaf = un.split('/').pop();
    const fragName = dict['/Lotus/Language/Fragments/' + leaf + 'Name']
      || dict['/Lotus/Language/Fragments/' + leaf];
    if (fragName) return cleanName(fragName);
  }

  // Fallback for known booster patterns (StoreItem paths use "3Day" but human names use "3 Day")
  const leaf = un.split('/').pop().replace(/StoreItem$/i, '');
  if (BOOSTER_NAME_MAP[leaf]) return BOOSTER_NAME_MAP[leaf];
  for (const [key, name] of Object.entries(BOOSTER_NAME_MAP)) {
    if (leaf.startsWith(key)) return name;
  }

  return cleanName(nameFromPath(un));
}

/**
 * Find an icon/thumbnail URL for an item by scanning export tables in order.
 * Returns a full browse.wf URL, or null if no image is found.
 * Falls back to a leaf-match search for recipe paths.
 */

const suffixIndexCache = new WeakMap()

function getSuffixIndex(tbl) {
  if (!suffixIndexCache.has(tbl)) {
    const index = new Map()
    for (const key of Object.keys(tbl)) {
      index.set(key.split('/').pop(), key)
    }
    suffixIndexCache.set(tbl, index)
  }
  return suffixIndexCache.get(tbl)
}

let activeExportImages = null;
let activeLeafImageMap = null;
let activeManifestImages = null;
let activeManifestImagesByPath = null;

function updateActiveExportImages(images) {
  activeExportImages = images;
  if (images) {
    activeLeafImageMap = new Map();
    for (const [k, v] of Object.entries(images)) {
      const leaf = k.split("/").pop();
      if (!activeLeafImageMap.has(leaf) || k.includes("StoreIcons")) {
        activeLeafImageMap.set(leaf, { path: k, hash: v?.contentHash });
      }
    }
  } else {
    activeLeafImageMap = null;
  }
}

function updateActiveExportManifest(manifest) {
  const entries = manifest?.Manifest || manifest || [];
  activeManifestImages = new Map();
  activeManifestImagesByPath = new Map();
  for (const entry of entries) {
    const texture = entry?.textureLocation;
    if (typeof texture !== 'string' || !entry?.uniqueName) continue;
    const separator = texture.lastIndexOf('!');
    if (separator <= 0 || separator === texture.length - 1) continue;
    const path = texture.slice(0, separator);
    const contentHash = texture.slice(separator + 1);
    const image = { path, contentHash };
    activeManifestImages.set(entry.uniqueName, image);
    activeManifestImagesByPath.set(path, image);
  }
}

// warframe-items currently carries stale wiki thumbnail filenames for these
// two newer Warframes. Keep the identity-to-icon correction at the shared
// resolver boundary so inventory cards, category tabs, and any other caller
// cannot reintroduce the 404 thumbnails.
const AUTHORITATIVE_ITEM_ICONS = {
  // If the DE manifest has no entry for this newer icon, use the verified
  // existing browse.wf cache path only as the LAST-RESORT community fallback.
  '/Lotus/Powersuits/Frumentarius/Frumentarius': '/Lotus/Interface/Icons/StoreIcons/Warframes/Frumentarius.png',
  '/Lotus/Powersuits/Choir/Choir': '/Lotus/Interface/Icons/StoreIcons/Warframes/Jade.png',
  '/Lotus/Types/Keys/CorpusCaptureKey': '/Lotus/Interface/Icons/StoreIcons/LevelKeys/CorpusVoidKey.png',
  '/Lotus/Types/Items/Research/CaptureKeyBlueprint': '/Lotus/Interface/Icons/StoreIcons/LevelKeys/CorpusVoidKey.png',
  '/Lotus/Types/Keys/NightmareKeyShipyardsRetrieval': 'asset-cache://content.warframe.com/PublicExport/ItemFallbacks/TethraShieldCipher.png',
  '/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpWeapon': '/Lotus/Interface/Icons/StoreIcons/Operator/Amps/SentTrainingAmpAssembled.png',
};

function resolveImage(un, ...tables) {
  const imageMap = activeExportImages;

  const imageUrl = (icon, uniqueName = un) => {
    const authoritativeIcon = AUTHORITATIVE_ITEM_ICONS[uniqueName];
    if (authoritativeIcon) icon = authoritativeIcon;
    if (!icon) return null;
    if (/^https:\/\/content\.warframe\.com\/PublicExport\//i.test(icon)) {
      return icon.replace(/^https:\/\/content\.warframe\.com\//i, 'asset-cache://content.warframe.com/');
    }
    if (icon.startsWith('http://') || icon.startsWith('https://')) return null;
    if (icon.startsWith('asset-cache://') || icon.startsWith('asset://') || icon.startsWith('data:')) {
      return icon;
    }
    const path = icon.startsWith('/') ? icon : `/${icon}`;
    let hash = imageMap?.[path]?.contentHash;
    let finalPath = path;

    const manifestImage = activeManifestImages?.get(uniqueName) || activeManifestImagesByPath?.get(path);
    if (manifestImage) {
      finalPath = manifestImage.path;
      hash = manifestImage.contentHash;
    }

    if (!hash && activeLeafImageMap) {
      const leaf = path.split("/").pop();
      const match = activeLeafImageMap.get(leaf);
      if (match && match.hash) {
        finalPath = match.path;
        hash = match.hash;
      }
    }

    return hash
      ? `asset-cache://content.warframe.com/PublicExport${finalPath}!${hash}`
      : `asset-cache://browse.wf${path}`;
  };

  const officialOverride = AUTHORITATIVE_ITEM_ICONS[un];
  if (officialOverride) return imageUrl(officialOverride, un);
  // Check exact match first
  for (const tbl of tables) {
    if (!tbl) continue;
    const entry = tbl?.[un];
    if (entry && (entry.icon || entry.thumbnail)) {
      const icon = entry.icon ?? entry.thumbnail;
      // Do not allow stale wiki.warframe.com thumbnails from supplemental
      // datasets to terminate the search before DE's export icon is used.
      if (/^https?:\/\//i.test(icon) && !/^https:\/\/content\.warframe\.com\/PublicExport\//i.test(icon)) continue;
      return imageUrl(icon, un);
    }
  }

  // If it's a recipe, try the leaf match
  if (un && un.includes('/Recipes/')) {
    const leaf = un.split('/').pop().replace('Blueprint', '');
    for (const tbl of tables) {
      if (!tbl) continue;
      const suffixIndex = getSuffixIndex(tbl)
      const matchKey = suffixIndex.get(leaf)
      if (matchKey && (tbl[matchKey]?.icon || tbl[matchKey]?.thumbnail)) {
        const icon = tbl[matchKey].icon ?? tbl[matchKey].thumbnail;
        if (/^https?:\/\//i.test(icon) && !/^https:\/\/content\.warframe\.com\/PublicExport\//i.test(icon)) continue;
        return imageUrl(icon, matchKey);
      }
    }
  }
  const manifestImage = activeManifestImages?.get(un);
  if (manifestImage) {
    return `asset-cache://content.warframe.com/PublicExport${manifestImage.path}!${manifestImage.contentHash}`;
  }

  // Last resort, for items whose export records carry no `icon` at all (e.g.
  // Nunchasa/DuelistBow: neither DE's nor the mirror's record has one): DE's
  // own image manifest is keyed by icon path, and its StoreIcons entries are
  // named after the item's uniqueName leaf. Exact filename match only, and only
  // inside StoreIcons, so this can turn a missing image into DE's real one but
  // never override an image found above.
  if (un && activeLeafImageMap) {
    const match = activeLeafImageMap.get(`${un.split('/').pop()}.png`);
    if (match?.hash && match.path.includes('/StoreIcons/')) {
      return `asset-cache://content.warframe.com/PublicExport${match.path}!${match.hash}`;
    }
  }
  return null;
}

// ─── Modular Item Helpers ─────────────────────────────────────────────────────

/** Parse a JSON UpgradeFingerprint string safely; returns {} on failure. */
function parseFP(raw) {
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

/**
 * Map a riven's internal ItemType path to a broad weapon category string
 * ('melee', 'pistol', 'rifle', 'shotgun', 'archgun', 'zaw', 'kitgun', 'unknown').
 * Used to bucket rivens into sub-tabs in the Rivens screen.
 */
function rivenWeaponType(itemType = '') {
  const t = (itemType || '').toLowerCase();
  if (t.includes('modularmelee') || t.includes('zaw')) return 'zaw';
  if (t.includes('modularpistol') || t.includes('kitgun')) return 'kitgun';
  if (t.includes('melee')) return 'melee';
  if (t.includes('sniper')) return 'sniper';
  if (t.includes('shotgun')) return 'shotgun';
  if (t.includes('pistol') || t.includes('sidearm')) return 'pistol';
  if (t.includes('rifle') || t.includes('bow') || t.includes('launcher') || t.includes('speargun')) return 'rifle';
  if (t.includes('archgun')) return 'archgun';
  return 'unknown';
}

/**
 * Extract the modular component names for an Operator Amp or Zaw.
 * Some amps store components in ModularParts; others encode them in UpgradeFingerprint.
 */
function resolveAmpComponents(sourceItem, dict, EW, ER) {
  const modParts = sourceItem?.ModularParts ?? [];
  if (modParts.length > 0) {
    return modParts.map(c => resolveName(c, dict, EW, ER)).filter(Boolean);
  }
  if (!sourceItem?.UpgradeFingerprint) return [];
  const fp = parseFP(sourceItem.UpgradeFingerprint);
  const compPaths = Array.isArray(fp.components) && fp.components.length > 0
    ? fp.components
    : Array.isArray(fp.ModularParts) && fp.ModularParts.length > 0
      ? fp.ModularParts
      : [];
  return compPaths.map(c => resolveName(c, dict, EW, ER)).filter(Boolean);
}

/** Extract component display names for a K-Drive from its ModularParts list. */
function resolveHoverboardComponents(sourceItem, dict, EW) {
  const modParts = sourceItem?.ModularParts ?? [];
  return modParts.map(c => resolveName(c, dict, EW)).filter(Boolean);
}

// ─── Relic Reward Resolution ──────────────────────────────────────────────────

/**
 * Main export.  Receives the raw inventory JSON (from call_api_helper via
 * main.rs) and the full exports bundle (from load_all_exports via main.rs).
 * Returns a single structured object with named arrays for every item category
 * plus account-level stats.  Consumed by Inventory.jsx, Mastery.jsx,
 * Relics.jsx, Rivens.jsx, and Dashboard.jsx.
 */
function detectModFrame(un, rarity, modName) {
  if (!un) return 'Normal Common';
  const r = (rarity ?? '').toLowerCase();
  const u = (un ?? '').toLowerCase();
  const n = (modName ?? '').toLowerCase();
  const check = (str) => u.includes(str.toLowerCase()) || n.includes(str.toLowerCase())
  if (u.includes('/fusers/')) return 'Fuser';
  // Path-based family markers (locale-independent): localized names would
  // otherwise miss the English name checks below. Verified zero collisions:
  // Galvanized = *SPMod paths, Amalgam = /DualSource/, Archon = /Kahl/,
  // Grimoire/Tome = /Grimoire/.
  if (/SPMod$/i.test(u)) return 'Galvanized';
  if (u.includes('/DualSource/')) return 'Amalgam';
  if (u.includes('/Kahl/')) return 'Archon';
  if (u.includes('/Grimoire/')) return 'Tome';
  if (check('Galvanized')) return 'Galvanized';
  if (check('Amalgam')) return 'Amalgam';
  if (check('Peculiar')) return 'Peculiar';
  if (u.includes('/immortal/antivirus')) return 'Antivirus';
  // Requiem: path contains /Immortal/ but NOT Antivirus
  if (u.includes('/immortal/') && !u.includes('/immortal/antivirus')) return 'Requiem';
  if (check('Archon')) return 'Archon';
  if (check('Grimoire')) return 'Tome';
  if (check('Tome')) return 'Tome';
  if (u.includes('/railjack/')) {
    if (r === 'uncommon') return 'Plexus Uncommon';
    if (r === 'rare') return 'Plexus Rare';
    return 'Plexus Common';
  }
  if (u.includes('/dataspike/potency/') || check('Potency')) return 'Potency';
  if (u.toLowerCase().includes('/antiques/') || u.toLowerCase().includes('/antique/') || check('Tektolyst')) return 'Tektolyst';
  if (r === 'uncommon') return 'Normal Uncommon';
  if (r === 'rare') return 'Normal Rare';
  if (r === 'legendary') return 'Normal Legendary';
  return 'Normal Common';
}

const TYPE_TO_EXPORT_CATEGORY = {
  WARFRAME: 'Warframe', PRIMARY: 'Primary', SECONDARY: 'Secondary',
  MELEE: 'Melee', STANCE: 'Stance', AURA: 'Aura', PARAZON: 'Parazon',
  SENTINEL: 'Sentinels', KAVAT: 'Beasts', KUBROW: 'Beasts', 'HELMINTH CHARGER': 'Beasts',
  'ARCH-GUN': 'Archgun', 'ARCH-MELEE': 'Archmelee', ARCHWING: 'Archgun',
}

const TYPE_TO_CATEGORY = {
  Rifle: 'Primary', Shotgun: 'Primary', Primary: 'Primary', Bows: 'Primary',
  Pistol: 'Secondary', Secondary: 'Secondary',
  Melee: 'Melee', Sword: 'Melee', Glaive: 'Melee', Heavy: 'Melee', NoFire: 'Melee',
  Warframe: 'Warframe', Avatar: 'Warframe', Necramech: 'Vehicles', Necromech: 'Vehicles',
  Sentinel: 'Sentinels', Sentinels: 'Sentinels',
  Kubrow: 'Beasts', Kavat: 'Beasts',
  Beast: 'Beasts', Beasts: 'Beasts',
  Stance: 'Stance',
  Aura: 'Aura',
  Exilus: 'Exilus',
  Railjack: 'Railjack', Avionic: 'Railjack',
  Archwing: 'Archgun', Archgun: 'Archgun',
  Archmelee: 'Archmelee',
  Parazon: 'Parazon', Hack: 'Parazon', DataSpike: 'Parazon', Nemesis: 'Parazon',
  Augment: 'Augment',
  Antique: 'Antique', Antiques: 'Antique', Immortal: 'Antique',
  KDrive: 'Vehicles', Vehicles: 'Vehicles', Hoverboard: 'Vehicles',
  // warframe-items (the WI_* background enrichment data) uses its own
  // human-readable `type` strings like "Companion Mod"/"Warframe Mod"
  // instead of DE's raw enum, and wins the merge in mergeWithOrig() since
  // it's non-null - TYPE_TO_EXPORT_CATEGORY's DE-enum keys never match once
  // that data has loaded, so items with no /Mods/ path segment (e.g. Sentinel
  // precepts under /Types/Sentinels/SentinelPrecepts/) fall all the way
  // through to the 'mods' fallback. Companion covers Sentinel/MOA/Hound
  // precepts here; Beast-specific ones are already caught earlier by the
  // /Kubrow//Kavat/ path check before this table is ever consulted.
  Companion: 'Sentinels',
  'Arch-Gun': 'Archgun', 'Arch-Melee': 'Archmelee',
}

function extractModCategory(exportType, un, entry) {
  // Try path-based detection first for more specific categories
  if (un) {
    // Check for Kubrow/Kavat deeper in path (these have SENTINEL export type).
    // Precept mods for these live under their own folder names, which don't
    // contain a literal "/Kubrow/" or "/Kavat/" segment - e.g.
    // /Types/Friendly/Pets/KubrowPetPrecepts/..., .../CatbrowPetPrecepts/...
    // (Kavat precepts are named "Catbrow" internally), and
    // .../CreaturePets/CreaturePrecepts/... (Vulpaphyla/Predasite). Without
    // these, they fall through to the type-string fallback below, where
    // warframe-items' generic "Companion Mod" bucket (once that background
    // enrichment loads) can't tell them apart from real Sentinel precepts.
    if (un.includes('/Kubrow/') || un.includes('/Kavat/') ||
        un.includes('KubrowPetPrecepts') || un.includes('CatbrowPetPrecepts') ||
        un.includes('CreaturePrecepts')) return 'Beasts'
    // MOA/Hound (Zanuka) precept mods - their own category, not lumped into
    // the generic Sentinels bucket they'd otherwise fall through to.
    if (un.includes('/MoaPets/') || un.includes('/ZanukaPets/')) return 'Robotic'
    // Requiem mods live under /Grimoire/, not /Mods/ at all, so none of the
    // path-based checks below (which all require "/Mods/") ever match them -
    // they'd otherwise fall through to whatever generic check catches them
    // next (AP_TACTIC -> Exilus for some, export-type fallback -> Secondary
    // for others), scattering one mod set across unrelated categories.
    if (un.includes('/Grimoire/')) return 'Tome'
    // All mods under /Immortal/ are Parazon mods (Requiem + Antivirus)
    if (un.includes('/Immortal/')) return 'Parazon'
    // Archwing melee needs explicit check before /Mods/Archwing/ matches Archwing→Archgun
    if (un.includes('/Archwing/Melee/')) return 'Archmelee'
    // Augment mods/cards
    if (un.includes('AugmentCard') || un.includes('AugmentMod')) return 'Augment'
    // Killswitch mods
    if (un.includes('Killswitch')) return 'Peculiar'
    // Beast stance mods - path-based before STANCE fallback
    if (un.includes('/Pets/BeastWeapons/')) return 'Beasts'
    const m2 = un.match(/\/Mods\/(?:Sets|PvPMods)\/([^/]+)/)
    if (m2 && TYPE_TO_CATEGORY[m2[1]]) return TYPE_TO_CATEGORY[m2[1]]
    const m = un.match(/\/Mods\/([^/]+)/)
    if (m && TYPE_TO_CATEGORY[m[1]]) return TYPE_TO_CATEGORY[m[1]]
  }
  // Check compatName for beast-vs-sentinel distinction
  if (entry?.compatName === 'BEAST') return 'Beasts'
  // Fall back to export type mapping
  if (exportType && exportType !== '---') {
    if (TYPE_TO_EXPORT_CATEGORY[exportType]) return TYPE_TO_EXPORT_CATEGORY[exportType]
    // warframe-items' own type strings ("Companion Mod", "Warframe Mod", ...)
    // instead of DE's raw enum - see TYPE_TO_CATEGORY's Companion/Arch-Gun/
    // Arch-Melee entries for why this table is checked too.
    const wfcdType = exportType.replace(/\s*Mod$/i, '').trim()
    if (TYPE_TO_CATEGORY[wfcdType]) return TYPE_TO_CATEGORY[wfcdType]
  }
  return null
}

// Exilus-slot compatibility is a trait that cuts across mod families (a
// Tome mod, a Warframe mod, a Primary mod, etc. can all be Exilus-slotted),
// not a family of its own - so this is tracked separately from
// extractModCategory's result instead of overriding it. A mod like Fass
// Canticle needs to show as both Tome AND Exilus, not one or the other.
const FLAWED_MOD_PATH = /^\/Lotus\/Upgrades\/Mods\/(?:[^/]+\/)*Beginner\//;

function isFlawedMod(entry, originalEntry, uniqueName) {
  // DE's `isStarter` flag marks a mod as the reduced-power "Flawed" variant
  // (formerly "Damaged Mods") sold as antiques near Cressa Tal in Iron Wake.
  // Its name loctag resolves to the exact same display string as the normal
  // mod - DE doesn't distinguish them by name at all - so without this
  // prefix the catalog's display-name dedup treats "Flawed Rush" as a
  // duplicate of "Rush" and silently drops one of the two real, separately
  // obtainable items.
  // The export does not set isStarter on any of them; the Beginner folder
  // in the path is the only marker, so check it too.
  return entry?.isStarter === true || originalEntry?.isStarter === true ||
    FLAWED_MOD_PATH.test(uniqueName || '')
}

function isModExilus(un, entry, originalEntry) {
  // DE's own field for this is `isUtility` (the mod screen's older internal
  // name for the Exilus slot) - not polarity. AP_TACTIC is just the Naramon
  // polarity value and most Naramon-polarized mods are ordinary mods, not
  // Exilus ones (verified against the wiki's List of Mods Exilus subcategory:
  // isUtility gives 152 matches vs. the wiki's 153, while polarity alone gives
  // 329 - more than double, nearly all false positives).
  return !!un && (un.includes('ExilusMod') || entry?.isUtility === true || originalEntry?.isUtility === true)
}

export function resolveArcaneDesc(levelStats, dict) {
  if (!levelStats || !Array.isArray(levelStats) || !levelStats.length) return ''
  const rankEntry = levelStats[levelStats.length - 1]
  if (Array.isArray(rankEntry?.stats)) {
    return rankEntry.stats.join('; ').replace(/<[^>]*>/g, '').replace(/[\r\n]+/g, ' ').trim()
  }
  if (!Array.isArray(rankEntry)) return ''
  const parts = rankEntry.map(statObj => {
    if (!statObj?.tag || !dict) return ''
    const tmpl = dict[statObj.tag] || dict['/' + statObj.tag] || ''
    if (!tmpl) return ''
    return tmpl.replace(/\|([^|]+)\|/g, (_, key) => {
      const val = statObj.sub?.[key]
      if (!val) return `|${key}|`
      if (typeof val === 'string') return dict[val] || dict['/' + val] || val
      if (val?.tag) {
        const vt = dict[val.tag] || dict['/' + val.tag] || ''
        if (vt) return vt.replace(/\|([^|]+)\|/g, (__, k) => val.sub?.[k] || `|${k}|`)
      }
      return String(val)
    })
  }).filter(Boolean)
  return parts.join('; ').replace(/<[^>]*>/g, '').trim()
}

const ARCANE_CATEGORY_FOLDER = {
  Antiques: 'Antique',
  OperatorAmps: 'Amp',
  OperatorArmour: 'Operator',
  Operator: 'Operator',
  Melee: 'Melee',
  Defensive: 'Warframe',
  Support: 'Warframe',
}

const ARCANE_DISPLAY_NAME_CATEGORY = {
  'akimbo slip shot': 'Secondary',
  'arcane acceleration': 'Warframe',
  'arcane aegis': 'Warframe',
  'arcane agility': 'Warframe',
  'arcane arachne': 'Warframe',
  'arcane avenger': 'Warframe',
  'arcane awakening': 'Warframe',
  'arcane barrier': 'Warframe',
  'arcane battery': 'Warframe',
  'arcane bellicose': 'Warframe',
  'arcane blade charger': 'Warframe',
  'arcane blessing': 'Warframe',
  'arcane bodyguard': 'Warframe',
  'arcane camisado': 'Warframe',
  'arcane circumvent': 'Warframe',
  'arcane concentration': 'Warframe',
  'arcane consequence': 'Warframe',
  'arcane crepuscular': 'Warframe',
  'arcane deflection': 'Warframe',
  'arcane double back': 'Warframe',
  'arcane energize': 'Warframe',
  'arcane eruption': 'Warframe',
  'arcane escapist': 'Warframe',
  'arcane expertise': 'Warframe',
  'arcane fury': 'Warframe',
  'arcane grace': 'Warframe',
  'arcane guardian': 'Warframe',
  'arcane healing': 'Warframe',
  'arcane hot shot': 'Warframe',
  'arcane ice': 'Warframe',
  'arcane ice storm': 'Warframe',
  'arcane impetus': 'Warframe',
  'arcane intention': 'Warframe',
  'arcane momentum': 'Warframe',
  'arcane nullifier': 'Warframe',
  'arcane persistence': 'Warframe',
  'arcane phantasm': 'Warframe',
  'arcane pistoleer': 'Warframe',
  'arcane power ramp': 'Warframe',
  'arcane precision': 'Warframe',
  'arcane primary charger': 'Warframe',
  'arcane pulse': 'Warframe',
  'arcane rage': 'Warframe',
  'arcane reaper': 'Warframe',
  'arcane resistance': 'Warframe',
  'arcane rise': 'Warframe',
  'arcane steadfast': 'Warframe',
  'arcane strike': 'Warframe',
  'arcane tanker': 'Warframe',
  'arcane tempo': 'Warframe',
  'arcane trickery': 'Warframe',
  'arcane truculence': 'Warframe',
  'arcane ultimatum': 'Warframe',
  'arcane universal fallout': 'Warframe',
  'arcane velocity': 'Warframe',
  'arcane victory': 'Warframe',
  'arcane warmth': 'Warframe',
  'cascadia accuracy': 'Secondary',
  'cascadia empowered': 'Secondary',
  'cascadia flare': 'Secondary',
  'cascadia overcharge': 'Secondary',
  'conjunction voltage': 'Secondary',
  'emergence dissipate': 'Operator',
  'emergence renewed': 'Operator',
  'emergence savior': 'Operator',
  'eternal eradicate': 'Amp',
  'eternal logistics': 'Amp',
  'eternal onslaught': 'Amp',
  'exodia brave': 'Zaw',
  'exodia contagion': 'Zaw',
  'exodia epidemic': 'Zaw',
  'exodia force': 'Zaw',
  'exodia hunt': 'Zaw',
  'exodia might': 'Zaw',
  'exodia triumph': 'Zaw',
  'exodia valor': 'Zaw',
  'fractalized reset': 'Primary',
  'longbow sharpshot': 'Primary',
  'magus accelerant': 'Operator',
  'magus aggress': 'Operator',
  'magus anomaly': 'Operator',
  'magus cadence': 'Operator',
  'magus cloud': 'Operator',
  'magus destruct': 'Operator',
  'magus drive': 'Operator',
  'magus elevate': 'Operator',
  'magus firewall': 'Operator',
  'magus glitch': 'Operator',
  'magus husk': 'Operator',
  'magus lockdown': 'Operator',
  'magus melt': 'Operator',
  'magus nourish': 'Operator',
  'magus overload': 'Operator',
  'magus repair': 'Operator',
  'magus replenish': 'Operator',
  'magus revert': 'Operator',
  'magus vigor': 'Operator',
  'melee afflictions': 'Melee',
  'melee animosity': 'Melee',
  'melee careen': 'Melee',
  'melee crescendo': 'Melee',
  'melee doughty': 'Melee',
  'melee duplicate': 'Melee',
  'melee exposure': 'Melee',
  'melee fortification': 'Melee',
  'melee influence': 'Melee',
  'melee retaliation': 'Melee',
  'melee vortex': 'Melee',
  'molt augmented': 'Warframe',
  'molt efficiency': 'Warframe',
  'molt reconstruct': 'Warframe',
  'molt vigor': 'Warframe',
  'pax bolt': 'Kitgun',
  'pax charge': 'Kitgun',
  'pax seeker': 'Kitgun',
  'pax soar': 'Kitgun',
  'primary blight': 'Primary',
  'primary bulwark': 'Primary',
  'primary crux': 'Primary',
  'primary deadhead': 'Primary',
  'primary debilitate': 'Primary',
  'primary dexterity': 'Primary',
  'primary exhilarate': 'Primary',
  'primary frostbite': 'Primary',
  'primary merciless': 'Primary',
  'primary obstruct': 'Primary',
  'primary overcharge': 'Primary',
  'primary plated round': 'Primary',
  'residual boils': 'Kitgun',
  'residual malodor': 'Kitgun',
  'residual shock': 'Kitgun',
  'residual viremia': 'Kitgun',
  'secondary deadhead': 'Secondary',
  'secondary dexterity': 'Secondary',
  'secondary encumber': 'Secondary',
  'secondary enervate': 'Secondary',
  'secondary fortifier': 'Secondary',
  'secondary irradiate': 'Secondary',
  'secondary kinship': 'Secondary',
  'secondary merciless': 'Secondary',
  'secondary outburst': 'Secondary',
  'secondary shiver': 'Secondary',
  'secondary surge': 'Secondary',
  'shotgun vendetta': 'Primary',
  'theorem contagion': 'Warframe',
  'theorem demulcent': 'Warframe',
  'theorem infection': 'Warframe',
  'virtuos forge': 'Amp',
  'virtuos fury': 'Amp',
  'virtuos ghost': 'Amp',
  'virtuos null': 'Amp',
  'virtuos shadow': 'Amp',
  'virtuos spike': 'Amp',
  'virtuos strike': 'Amp',
  'virtuos surge': 'Amp',
  'virtuos tempo': 'Amp',
  'virtuos trojan': 'Amp',
  'zid-an asheir': 'Antique',
  'zid-an haras': 'Antique',
  'zid-an osbok': 'Antique',
  'zid-an sek-eel': 'Antique',
  'zid-an uskos': 'Antique',
}

function detectArcaneCategory(un, name) {
  if (!un) return 'Arcanes'
  const normalizedName = (name ?? '').toLowerCase()
  if (ARCANE_DISPLAY_NAME_CATEGORY[normalizedName]) return ARCANE_DISPLAY_NAME_CATEGORY[normalizedName]
  const m = un.match(/\/CosmeticEnhancers\/([^/]+)/)
  if (!m) return 'Arcanes'
  const folder = m[1]
  if (ARCANE_CATEGORY_FOLDER[folder]) return ARCANE_CATEGORY_FOLDER[folder]
  if (normalizedName.startsWith('primary ')) return 'Primary'
  if (normalizedName.startsWith('secondary ')) return 'Secondary'
  if (normalizedName.startsWith('melee ')) return 'Melee'
  if (normalizedName.startsWith('pax ') || normalizedName.startsWith('residual ')) return 'Kitgun'
  if (normalizedName.startsWith('exodia ')) return 'Zaw'
  if (normalizedName.startsWith('magus ') || normalizedName.startsWith('emergence ')) return 'Operator'
  if (normalizedName.startsWith('virtuos ') || normalizedName.startsWith('eternal ')) return 'Amp'
  if (normalizedName.startsWith('zid-an ') || normalizedName.startsWith('arcane ') || normalizedName.startsWith('molt ') || normalizedName.startsWith('theorem ')) return 'Warframe'
  return folder
}

export function parseInventory(raw, exports, dict, locale = 'en', i18nData = null) {
  updateActiveExportImages(exports?.ExportImages ?? null);
  updateActiveExportManifest(exports?.ExportManifest ?? null);
  // Prime Set drone bundles are the DE source of their official artwork. The
  // bundle key is not the recipe/result key used by the inventory model, so
  // index each official bundle icon by its canonical component identities.
  const primeSetBundleImages = {};
  for (const [bundleKey, bundle] of Object.entries(exports?.ExportBundles ?? {})) {
    // A Prime Set bundle is the item-specific DE artwork source. Broader
    // vault packs also contain these components but have unrelated pack art.
    if (!/\/Packages\/(?:[^/]+\/)*[^/]+PrimeSet$/i.test(bundleKey)) continue;
    if (!bundle?.icon || !Array.isArray(bundle.components)) continue;
    for (const component of bundle.components) {
      const typeName = component?.typeName;
      if (typeof typeName !== 'string') continue;
      const canonical = typeName.replace('/StoreItems/', '/');
      primeSetBundleImages[canonical] = { icon: bundle.icon };
    }
  }
  if (!raw || typeof raw !== 'object' || !exports) return { all: [] };
  dict = (dict && Object.keys(dict).length > 0) ? dict : (exports?.['dict.en'] || exports?.dict || {})

  const toMap = (data, wrapperKey) => {
    if (!data) return {};
    let arr = data;
    if (typeof data === 'object' && !Array.isArray(data)) {
      if (wrapperKey && data[wrapperKey]) arr = data[wrapperKey];
      else {
        const keys = Object.keys(data);
        if (keys.length === 1) arr = data[keys[0]];
      }
    }
    if (Array.isArray(arr)) {
      const map = {};
      for (const item of arr) {
        const key = item.uniqueName || item.ItemType || item.name;
        if (key) map[key] = item;
      }
      return map;
    }
    return arr || {};
  };

  // ── Riven tag info (export-derived) ──
  // Per-riven-type stat bases, affix syllables, and dict lockeys, rebuilt from
  // ExportUpgrades' /Lotus/Upgrades/Mods/Randomized/<type> entries on every
  // parse (cheap: ~10ms). The old hardcoded riven_tags.json blob and
  // per-locale rivenStats tables are gone — DE's own data and dict strings
  // now drive the riven stat formula, constructed name, and labels.
  const buildRivenTagInfo = () => {
    const info = {};
    const upMap = toMap(exports.ExportUpgrades, 'ExportUpgrades');
    for (const [un, entry] of Object.entries(upMap)) {
      if (!un.includes('/Randomized/')) continue;
      const typeName = un.split('/').pop();
      const byTag = info[typeName] = info[typeName] || {};
      for (const ue of entry.upgradeEntries || []) {
        const uv = ue.upgradeValues && ue.upgradeValues[0];
        const syllable = (k) => {
          if (!k) return '';
          const v = dict[k] || dict[k.replace(/^\//, '')] || '';
          return typeof v === 'string' && !isLotusPath(v) ? v.replace(/<[^>]*>/g, '').trim() : '';
        };
        byTag[ue.tag] = {
          value: uv?.value ?? 0.01,
          prefix: syllable(ue.prefixTag),
          suffix: syllable(ue.suffixTag),
          canBeBuff: !!ue.canBeBuff,
          canBeCurse: !!ue.canBeCurse,
          locTag: uv?.locTag || null,
        };
      }
    }
    return info;
  };
  const rivenTagInfo = buildRivenTagInfo();

  // ── warframe-items data (pre-resolved names, descriptions, images) ──
  // When WI maps are available (injected by MonitoringContext), they serve as
  // the primary lookup source.  Entries missing from WI are supplemented from
  // the original public-export-plus data.
  const useWI = !!exports.WI_Warframes;

  const mergeWithOrig = (wiMap, origKey) => {
    const map = wiMap ? { ...wiMap } : {};
    if (origKey && exports[origKey]) {
      const origMap = toMap(exports[origKey], origKey);
      for (const [un, origEntry] of Object.entries(origMap)) {
        if (map[un]) {
          // Copy the entry before mutating — map is a shallow spread of the WI
          // map, so entries are shared references; writing into them in place
          // would poison exports.WI_* with loctags for later readers (riven
          // weapon_name_en must stay English for the price model).
          map[un] = { ...map[un] };
          // Supplement WI entry with original fields it doesn't have.
          // Names: WI entries pre-resolve names to English literals, which
          // would defeat dict-based localization. When the original export
          // entry carries a dict loctag that resolves in the active locale
          // dict, prefer it so resolveName() localizes the name.
          const origName = origEntry?.name;
          const locValue = isLotusPath(origName) ? dict[origName] : null;
          if (locValue && !isLotusPath(locValue)) {
            map[un].name = origName;
          }
          // Same as names: WI descriptions are pre-resolved to English literals
          // by warframe-items; when the original export carries a dict loctag that
          // resolves in the active locale dict, prefer the lockey so the desc
          // localizes (e.g. Adarza Kavat's English flavor text → Turkish).
          const origDesc = origEntry?.description;
          const descLocValue = isLotusPath(origDesc) ? dict[origDesc] : null;
          if (descLocValue && !isLotusPath(descLocValue)) {
            map[un].description = origDesc;
          }
          for (const [k, v] of Object.entries(origEntry)) {
            if ((map[un][k] === undefined || map[un][k] === null) && v != null) {
              map[un][k] = v;
            }
          }
          // Icons: prefer the original export's INTERNAL card path
          // (/Lotus/Interface/Cards/Images/...) over warframe-items' remote
          // wikiaThumbnail. Internal paths join onto the locally-exported
          // cardImagesPath (convertFileSrc(cardImagesPath + iconPath)); the
          // remote URL only gets mangled into `card-imageshttps://...` 404s.
          const origIcon = origEntry?.icon;
          if (
            typeof origIcon === 'string' &&
            isLotusPath(origIcon) &&
            typeof map[un].icon === 'string' &&
            /^https?:\/\//.test(map[un].icon)
          ) {
            map[un].icon = origIcon;
          }
          // Relic category/era: warframe-items' relic data doesn't reliably
          // track DE's newer Requiem/Immortal relic categorization (I/II/
          // III/IV/Eterna instead of the classic era-lettered categories) -
          // it can carry a stale/generic category for these keys, which the
          // generic "only fill in undefined fields" merge above would never
          // override since the field isn't actually undefined. DE's own
          // export is authoritative for these short categorical labels
          // (unlike names/descriptions, which need dict-loctag handling),
          // so always prefer it here. Confirmed live 2026-08-10: without
          // this, all four Requiem I-IV relics collapsed into one garbled
          // "Requiem Relics Relic" group instead of four separate ones.
          if (origKey === 'ExportRelics') {
            if (origEntry?.category != null) map[un].category = origEntry.category;
            if (origEntry?.era != null) map[un].era = origEntry.era;
          }
          // Mod type/compatName: warframe-items uses its own human-readable
          // type strings ("Companion Mod", "Warframe Mod", ...) instead of
          // DE's raw enum (SENTINEL, KAVAT, KUBROW, ...), and since the field
          // isn't undefined the generic merge above never overrides it.
          // extractModCategory's fallback table only knows DE's enum, so once
          // this data loads, any mod without a "/Mods/" path segment (Kavat/
          // Kubrow/Sentinel precepts, which live under /Types/.../Precepts/)
          // gets misclassified or dumped in a generic fallback bucket. DE's
          // own export is authoritative for these two fields - always prefer
          // it, the same way relic category/era is forced above.
          if (origKey === 'ExportUpgrades') {
            // type: only override when DE actually defines one, so items DE
            // leaves untyped can still fall back to WI's guess for
            // classification purposes (type is never shown to the user
            // directly, only used to pick a category).
            if (origEntry?.type != null) map[un].type = origEntry.type;
            // compatName: unconditional, exact match to DE's value (including
            // clearing it to null when DE has none) - this is displayed
            // directly to the user as a per-companion/weapon filter label, so
            // it must never silently keep a WI guess DE doesn't corroborate.
            map[un].compatName = origEntry?.compatName ?? null;
          }
        } else {
          // Entry only in original data
          map[un] = origEntry;
        }
      }
    }
    return map;
  };

  const EWf = useWI
    ? mergeWithOrig(exports.WI_Warframes, 'ExportWarframes')
    : toMap(exports.ExportWarframes, 'ExportWarframes');
  const EW = useWI
    ? mergeWithOrig(exports.WI_Weapons, 'ExportWeapons')
    : toMap(exports.ExportWeapons, 'ExportWeapons');
  const ES = useWI
    ? mergeWithOrig(exports.WI_Sentinels, 'ExportSentinels')
    : toMap(exports.ExportSentinels, 'ExportSentinels');
  const EM = useWI
    ? mergeWithOrig(exports.WI_Upgrades, 'ExportUpgrades')
    : toMap(exports.ExportUpgrades, 'ExportUpgrades');
  // DE's own export is the only source that carries the `isUtility` flag
  // that marks a mod Exilus-compatible - the WI_Upgrades catalog merged into
  // EM above does not preserve it, so isModExilus() must check this
  // untouched map instead of EM for that one field.
  const originalUpgradesMap = toMap(exports.ExportUpgrades, 'ExportUpgrades');
  // Merge Railjack avionics into EM
  if (exports.ExportAvionics) {
    const avMap = toMap(exports.ExportAvionics, 'ExportAvionics');
    for (const [un, entry] of Object.entries(avMap)) {
      if (!EM[un]) EM[un] = entry;
    }
  }
  // Merge locale-specific ExportUpgrades from DE public manifest (localized levelStats)
  // These override the English stats with proper translations.
  if (exports.ExportUpgradesLocalized) {
    const locArr = exports.ExportUpgradesLocalized.ExportUpgrades || exports.ExportUpgradesLocalized;
    const locMap = toMap(locArr, 'ExportUpgrades');
    for (const [un, entry] of Object.entries(locMap)) {
      if (!EM[un]) continue;
      if (entry.levelStats) EM[un].levelStats = entry.levelStats;
      // Locale manifests (e.g. TR) ship mod/augment names as literal
      // translations. The dict only resolves these to English, so prefer the
      // manifest's literal name (non-loctag) whenever one exists.
      if (typeof entry.name === 'string' && entry.name && !isLotusPath(entry.name)) {
        EM[un].name = entry.name;
      }
    }
  }
  // Same for patched ExportAvionics
  if (exports.ExportAvionicsFixed) {
    for (const [un, entry] of Object.entries(exports.ExportAvionicsFixed)) {
      if (EM[un]) {
        if (entry.levelStats && !EM[un].levelStats) {
          EM[un].levelStats = entry.levelStats;
        }
        if (entry.icon) {
          EM[un].icon = entry.icon;
        }
      }
    }
  }
  // Manual icon overrides for mods whose export data lacks an icon field
  // (e.g. Railjack avionics, some Antivirus/Immortal variants). An internal
  // /Lotus/... card path beats a remote wikiaThumbnail so the local export is
  // used instead of a mangled card-imageshttps://... remote URL.
  if (exports.ModIconMap) {
    for (const [un, iconPath] of Object.entries(exports.ModIconMap)) {
      if (EM[un] && (!EM[un].icon || /^https?:\/\//.test(EM[un].icon))) {
        EM[un].icon = iconPath;
      }
    }
  }
  // Several Railjack tactical mods (e.g. Death Blossom) share one generic
  // placeholder card image in ModIconMap (RailjackModGenericNN.png) - the
  // real per-ability icon only exists in this separate overlay table. Apply
  // it after ModIconMap so those mods don't render the generic placeholder.
  if (exports.CardOverlayMap) {
    for (const entry of Object.values(EM)) {
      if (!entry?.icon) continue;
      const key = entry.icon.replace(/^\//, '');
      const overlay = exports.CardOverlayMap[key];
      if (overlay) entry.icon = `/${overlay}`;
    }
  }
  const EA = useWI
    ? mergeWithOrig(exports.WI_Arcanes, 'ExportArcanes')
    : toMap(exports.ExportArcanes, 'ExportArcanes');
  // Keep the DE export maps available as authoritative identity/name sources.
  // The optional warframe-items maps can contain generic or stale display names
  // for some Arcanes and Gear entries, even when their unique names match.
  const EAOrig = toMap(exports.ExportArcanes, 'ExportArcanes');
  const ER = useWI
    ? mergeWithOrig(exports.WI_Resources, 'ExportResources')
    : toMap(exports.ExportResources, 'ExportResources');
  const ERel = useWI
    ? mergeWithOrig(exports.WI_Relics, 'ExportRelics')
    : toMap(exports.ExportRelics, 'ExportRelics');
  const ERew = toMap(exports.ExportRewards, 'ExportRewards');
  const ERecipe = toMap(exports.ExportRecipes, 'ExportRecipes');
  // Quest/clan keys (ExportKeys) are recipe results and ingredients in the
  // Foundry; without this catalog their names fall back to path-derived
  // spellings ("Dojo Key" instead of DE's official "Clan Key").
  const EKeys = toMap(exports.ExportKeys, 'ExportKeys');
  const ECust = useWI
    ? mergeWithOrig(exports.WI_Customs, 'ExportCustoms')
    : toMap(exports.ExportCustoms, 'ExportCustoms');
  const EGear = useWI
    ? mergeWithOrig(exports.WI_Gear, 'ExportGear')
    : toMap(exports.ExportGear, 'ExportGear');
  const EGearOrig = toMap(exports.ExportGear, 'ExportGear');
  const ECustOrig = toMap(exports.ExportCustoms, 'ExportCustoms');
  const EB = toMap(exports.ExportBundles, 'ExportBundles');
  const EDrones = toMap(exports.ExportDrones, 'ExportDrones');
  const EFusion = toMap(exports.ExportFusionBundles, 'ExportFusionBundles');
  const EOther = toMap(exports.ExportOther ?? exports.ExportSortieRewards?.ExportOther, 'ExportOther');

  // ── XP lookup ──
  // inventory.XPInfo contains per-item affinity totals, referenced by ItemType.
  // We build a quick map here so createItem can look it up in O(1).
  const xpMap = {};
  (raw.XPInfo ?? []).forEach(i => {
    if (i.ItemType) xpMap[i.ItemType] = i.XP ?? 0;
  });

  // ── Owned-item index ──
  // We first group all owned instances by their ItemType (unique name) so that
  // later per-category processors can quickly check "does the player own this?"
  // without iterating the whole inventory each time.
  const ownedItems = {};
  const processList = (list) => {
    for (const item of (list ?? [])) {
      const un = item.ItemType;
      if (!un) continue;
      if (!ownedItems[un]) ownedItems[un] = [];
      ownedItems[un].push(item);
    }
  };

  [
    raw.Suits, raw.LongGuns, raw.Pistols, raw.Melee,
    raw.Sentinels, raw.KubrowPets, raw.MoaPets, raw.ZanukaPets, raw.SentinelWeapons,
    raw.SpaceMelee, raw.SpaceGuns, raw.MechSuits, raw.OperatorAmps,
    raw.SpaceSuits, raw.Hoverboards, raw.Drones, raw.DrifterMelee
  ].forEach(processList);

  const subsumedSet = new Set((raw.InfestedFoundry?.ConsumedSuits ?? []).map(s => s.s).filter(Boolean));
  const evoList = raw.EvolutionProgress ?? [];
  const evolutionProgress = new Set(evoList.map(e => e.ItemType).filter(Boolean));
  const adapterFamilies = new Set((raw.MiscItems ?? [])
    .map(item => item?.ItemType)
    .filter(itemType => typeof itemType === 'string' && itemType.includes('IncarnonUnlocker')));
  const evolutionLevels = new Map(evoList.filter(e => e.ItemType).map(e => [e.ItemType, e.EvolutionLevel]));

  // ── createItem ──
  // Central factory used by every category processor.
  // Resolves name, image, rank, mastery XP, and metadata for one item instance.
  const createItem = (un, category, nameTbls, imgTbls, sourceItem = null) => {
    // For un-polarized overlevelable weapons, use capped XP from xpMap
    // XPInfo caps XP at 30² × 500 = 450000 for un-polarized weapons
    const isOverlevelable = getRankLimit(un, category, EM, EA, EW) === 40;
    const hasPolarization = (sourceItem?.Polarized ?? 0) > 0;
    const useCappedXP = isOverlevelable && !hasPolarization;

    const xp = useCappedXP ? (xpMap[un] ?? 0) : (sourceItem?.XP ?? xpMap[un] ?? 0);
    const limit = getRankLimit(un, category, EM, EA, EW);

    // For mods, prioritize rank from Fingerprint or Item data over XP calculation
    const fp = sourceItem?.UpgradeFingerprint ? parseFP(sourceItem.UpgradeFingerprint) : null;
    let rank = parseInt(fp?.lvl ?? sourceItem?.UpgradeLevel ?? -1, 10);

    if (rank === -1) {
      // Cap rank at the actual achievable max for this weapon's forma count.
      // XPInfo accumulates XP across forma resets, so raw xpMap values can
      // exceed rank-40 thresholds even for a 1-forma weapon - without this
      // cap, any polarized weapon with enough accumulated XP shows as rank 40.
      const formaCount = sourceItem?.Polarized ?? 0;
      const effectiveMaxRank = isOverlevelable
        ? (hasPolarization ? 30 + Math.min(formaCount * 2, 10) : 30)
        : limit;
      rank = calculateRank(xp, category, un, effectiveMaxRank);
    }

    // Mastery XP: rank * (100 for weapons, 200 for heavy)
    // For overlevelable weapons, polarization affects mastery calculation
    const heavyCategories = [
      'warframes', 'companions', 'necramechs', 'archwings',
      'sentinels', 'moas', 'hounds', 'beasts', 'robotics', 'plexus', 'kdrives'
    ];
    const baseMasteryPerRank = heavyCategories.includes(category) ? 200 : 100;

    // Modular items (MOAs, Hounds, Zaws, Kitguns, Amps) only grant mastery when Gilded
    const modularCategories = ['moas', 'hounds', 'zaws', 'kitguns', 'amps'];
    const isModular = modularCategories.includes(category);

    // Gilding is indicated by: Features bit 0 set, or has CustomName, or Polarized > 0.
    // Zaw Tips and Kitgun Barrels (the mastery-bearing piece for those two
    // categories) are identified purely by XP - the player's actual built
    // weapon lives in raw.Melee/raw.Pistols under its OWN generated identity
    // (encoding which Tip/Barrel/Grip was used in its Fingerprint), never
    // under the Tip/Barrel's own uniqueName, so `sourceItem` is always null
    // here and the Features/Polarized/CustomName check above can never fire.
    // Per this function's own "only grant mastery when Gilded" rule, a
    // modular part only ever accrues XP in the first place after Gilding -
    // so real recorded XP alone is proof of Gilding for these XP-only-
    // identified parts. Confirmed against the user's real account data:
    // "Balla" (a Zaw Tip) has 44,681,109 XP but no raw.Melee entry of its
    // own, and was wrongly shown as unmastered/unowned before this fix.
    const isGilded = (sourceItem?.Features & 1) ||
      (sourceItem?.Polarized > 0) ||
      (typeof sourceItem?.CustomName === 'string' && !isLotusPath(sourceItem.CustomName)) ||
      (!sourceItem && xp > 0);
    const grantsMastery = !isModular || isGilded;

    // Get polarization count from sourceItem
    const polarizeCount = sourceItem?.Polarized ?? 0;

    let mastery_xp, max_mastery_xp, mastered;
    const baseMasteryAtMax = limit * baseMasteryPerRank;

    if (isOverlevelable && hasPolarization) {
      // Polarized overlevelable: base is 30 * baseMasteryPerRank
      const baseXP = 30 * baseMasteryPerRank;
      if (rank <= 30) {
        // If still at or below 30, mastery is locked at base value
        mastery_xp = baseXP;
      } else {
        // Beyond 30: base + extra per rank beyond 30 (still 100 per rank)
        mastery_xp = baseXP + (rank - 30) * baseMasteryPerRank;
      }
      // Max rank depends on polarization (2 extra per forma, max 10 extra = 40)
      const effectiveMaxRank = 30 + Math.min(polarizeCount * 2, 10);
      max_mastery_xp = baseXP + Math.max(0, effectiveMaxRank - 30) * baseMasteryPerRank;
      mastered = rank >= effectiveMaxRank;
    } else if (hasPolarization) {
      // Polarized: once maxed, permanently grants max mastery
      // Forma resets rank but keeps the mastered status
      mastery_xp = baseMasteryAtMax;
      max_mastery_xp = baseMasteryAtMax;
      mastered = true;
    } else {
      // Normal weapons or un-polarized overlevelable
      // For companion types:
      // - Kubrows and Kavats: always give mastery at max rank (no gilding)
      // - MOAs, Predasites, Vulpaphylas, Hounds: need gilding to give mastery
      const isKubrow = un.includes('/KubrowPets/') || un.toLowerCase().includes('kubrow');
      const isKavat = un.includes('/Kavat/') || un.toLowerCase().includes('kavat');
      const isBeast = category === 'beasts';

      // Gilding is indicated by having a non-empty Name in Details
      const hasName = sourceItem?.Details?.Name && sourceItem.Details.Name.length > 0;

      const beastRankRaw = sourceItem?.UpgradeLevel;
      const beastRank = beastRankRaw ? parseInt(beastRankRaw, 10) : rank;
      const effectiveRank = (isBeast && beastRank > 0) ? beastRank : rank;

      if (isBeast) {
        const needsGilding = !isKubrow && !isKavat;

        if (!needsGilding || hasName) {
          // Kubrows/Kavats always give mastery, or others if they have a name (gilded)
          mastery_xp = effectiveRank * baseMasteryPerRank;
          mastered = effectiveRank >= limit;
        } else {
          // Predasite/Vulpaphyla/Hound not gilded - no mastery
          mastery_xp = 0;
          mastered = false;
        }
      } else {
        mastery_xp = grantsMastery ? (effectiveRank * baseMasteryPerRank) : 0;

        // Correct threshold: Affinity XP needed for max rank = limit² * baseXPPerRank
        const isHeavy = heavyCategories.includes(category);
        const baseXPPerRank = isHeavy ? 1000 : 500;
        const affinityThreshold = limit * limit * baseXPPerRank;
        const lifetimeMastered = xp >= affinityThreshold;

        mastered = grantsMastery && ((sourceItem?.mastered ?? false) || lifetimeMastered);
      }
      max_mastery_xp = limit * baseMasteryPerRank;
    }

    let baseName = resolveName(un, dict, locale, ...nameTbls);
    if (un.includes('/BoardSuit')) baseName = 'Merulina';

    let name = baseName;
    let image = resolveImage(un, ...imgTbls);

    const customName = sourceItem?.ItemName || sourceItem?.CustomName || sourceItem?.Details?.Name;
    if (typeof customName === 'string' && customName && !isLotusPath(customName) && customName !== name) {
      name = `${customName} (${baseName})`;
    }

    // Reuse fp from rank calculation
    let components = [];

    if (category === 'amps') {
      components = resolveAmpComponents(sourceItem, dict, EW, ER);
      const prismPart = sourceItem?.ModularParts?.[0] || parseFP(sourceItem.UpgradeFingerprint)?.ModularParts?.[0];
      if (prismPart) image = resolveImage(prismPart, EW, ER);
      if (un.includes('DrifterPistol')) name = 'Sirocco';
      else name = (typeof customName === 'string' && customName && !isLotusPath(customName)) ? customName : 'Operator Amp';
    } else {
      components = fp?.components?.map(c => resolveName(c, dict, locale, EW, ES, ER, EA)) ?? [];
    }

    if (!image && fp?.components?.length > 0) {
      for (const compUn of fp.components) {
        image = resolveImage(compUn, EW, ES, ER, EWf, EA);
        if (image) break;
      }
    }

    const entry = nameTbls[0]?.[un];
    const descLoctag = entry?.description ?? '';
    const rawDesc = typeof descLoctag === 'string' && descLoctag
      ? (isLotusPath(descLoctag)
          ? (dict[descLoctag] || dict['/' + descLoctag] || '')
          : descLoctag)
      : '';
    const description = rawDesc ? rawDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim() : '';

    return {
      unique_name: un,
      name,
      image,
      category,
      description,
      xp,
      rank,
      max_rank: isOverlevelable
        ? (hasPolarization ? 30 + Math.min((sourceItem?.Polarized ?? 0) * 2, 10) : 30)
        : limit,
      mastery_xp,
      max_mastery_xp,
      // Warframe keeps lifetime affinity XP for a weapon even after it's sold
      // or dissolved (mastery fodder) - xpMap having an entry means "was
      // ranked up at some point", not "currently in inventory". `owned` must
      // reflect current possession only; `mastered` above already carries
      // the lifetime-XP signal correctly.
      // Exception: Zaw Tips/Kitgun Barrels have no `sourceItem` at all (see
      // the isGilded comment above) - there's no separate "do I still have
      // this specific part" signal to check for these, and the existing
      // (unused) zawStrikes/kitgunChambers computations elsewhere in this
      // file already treat `xp > 0` as "owned" for exactly this reason, so
      // this matches established precedent rather than inventing a new rule.
      owned: !!sourceItem || (isModular && xp > 0),
      mastered,
      // wfcd's own curated data marks some items (e.g. non-Head Zanuka Hound
      // body/legs/tail parts) masterable:false - they're real, ownable crafting
      // components but have no in-game mastery state of their own. Default to
      // true since DE's raw export never carries this field.
      //
      // Exception: wfcd's Melee.json also marks the Zaw Tip record itself
      // masterable:false (a part isn't directly masterable under wfcd's own
      // schema - the assembled weapon is), which directly contradicts this
      // function's own established convention just above: the Tip/Barrel IS
      // the mastery-bearing identity for modular weapons, identified by the
      // same "no sourceItem, real XP" signal as isGilded. Trusting wfcd's
      // flag literally for exactly this case made Balla/Plague Keewar
      // (real, mastered Zaws) vanish from both the Mastered and Unmastered
      // filters, since `masterable === false` fails both. Force true for
      // this specific, narrow case instead of trusting wfcd's part-schema
      // flag.
      masterable: (isModular && !sourceItem && xp > 0) ? true : (entry?.masterable !== false),
      subsumed: subsumedSet.has(un),
      // Some Prime weapons have VT_NORMAL or no variantType and a path that does
      // not end in "Prime": the path starts with it (PrimeCorufellScytheWeapon)
      // or only the plain-text export name says it (Galariak Prime: GrnDrillScythe).
      is_prime: entry?.variantType === 'VT_PRIME'
        || /(^Prime|Prime$)/i.test(un.split('/').filter(Boolean).at(-1) ?? '')
        || (typeof entry?.name === 'string' && !entry.name.startsWith('/Lotus/Language/') && / Prime$/.test(entry.name)),
      is_incarnon: isIncarnonWeapon({ unique_name: un }, evolutionProgress, adapterFamilies, INCARNON_FAMILY_MAP),
      incarnon_evolution_level: evolutionLevels.get(un) ?? (evolutionLevels.get(un.split('/').pop()) ?? -1),
      quantity: sourceItem?.ItemCount ?? (sourceItem ? 1 : 0),
      formas: sourceItem?.Polarized ?? 0,
      components,
      ...sourceItem
    };
  };

  const processCategory = (map, category, nameTbls, imgTbls, filterFn = null) => {
    const results = [];
    for (const [un, entry] of Object.entries(map)) {
      if (filterFn && !filterFn(entry, un)) continue;
      const instances = ownedItems[un];
      // `category` may be a resolver (entry, un) => categoryString instead of
      // a fixed string - needed so mastery computation inside createItem
      // (which gates Kitgun/Zaw/Amp mastery on `modularCategories.includes
      // (category)`) sees the real modular category up front, rather than a
      // generic 'weapons' string that gets relabeled to 'kitguns'/'zaws'
      // only after mastery was already computed under the wrong category.
      const resolvedCategory = typeof category === 'function' ? category(entry, un) : category;
      (instances ?? [null]).forEach(inst => results.push(createItem(un, resolvedCategory, nameTbls, imgTbls, inst)));
    }
    return results;
  };

  const warframes = processCategory(EWf, 'warframes', [EWf], [EWf],
    (e, un) => e.productCategory === 'Suits' && !un.includes('SpaceSuits') && !un.includes('MechSuits'));

  // Real Kitgun chamber (mastery-bearing barrel) paths - verified against the
  // actual export data, not guessed from a plausible-looking substring. The
  // previous `un.includes('ModularPistol') || un.includes('ModularPrimary')`
  // check matched zero real Kitgun parts (those substrings only appear on an
  // unrelated Corpus Vandal pistol, itself excluded by the Vandal check) -
  // real Kitgun parts live under these two prefixes instead. Zaw's
  // `ModularMelee` check is separately confirmed correct against real data
  // (e.g. /Lotus/Weapons/Ostron/Melee/ModularMelee01/Tip/...).
  const KITGUN_BARREL_PREFIXES = [
    '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/',
    '/Lotus/Weapons/Infested/Pistols/InfKitGun/Barrels/',
  ];
  const isKitgunPart = (un) => KITGUN_BARREL_PREFIXES.some((p) => un.startsWith(p));

  // Kitgun/Zaw parts must resolve to their real modular category up front
  // (not the generic 'weapons' string) so createItem's Gilded-only-mastery
  // gate for modular items actually applies to them - see processCategory's
  // comment above. Same isKitgun/isZaw check the classification loop below
  // uses for which parts to display, just applied earlier for mastery.
  const weaponsRaw = processCategory(EW, (e, un) => {
    if (isKitgunPart(un)) return 'kitguns';
    if (un.includes('ModularMelee') && !un.includes('Vandal') && !un.includes('Wraith') && !un.includes('Prisma')) return 'zaws';
    return 'weapons';
  }, [EW], [EW], (e) => {
    if (e.sentinel) return false;
    if (['SpaceGuns', 'SpaceMelee', 'SentinelWeapons', 'CrewShipWeapons'].includes(e.productCategory)) return false;
    // Include hidden weapons if they are known special variants
    const name = (e.name || "").toLowerCase();
    const isSpecial = name.includes('vandal') || name.includes('wraith') || name.includes('prisma') || name.includes('prime');
    // Exalted weapons (DE productCategory SpecialItems) are hidden from the Codex
    // but appear in the Arsenal once the ability is unlocked; list them all.
    if (e.excludeFromCodex && !isSpecial && e.productCategory !== 'SpecialItems') return false;
    return true;
  });

  const primary = [], secondary = [], melee = [], kitguns = [], zaws = [];
  // Owned exalted weapons are recorded in raw.SpecialItems, not the weapon lists.
  const ownedSpecialItems = new Set((raw.SpecialItems ?? []).map((x) => x?.ItemType?.replace('/StoreItems/', '/')).filter(Boolean));
  weaponsRaw.forEach(i => {
    const e = EW[i.unique_name];
    if (!e) return;
    // DE lists each Duviri melee twice under the same name: the Drifter's
    // version (productCategory DrifterMelee) and the Warframe version (Melee).
    // Mark the Drifter one so the two rows can be told apart. The Drifter
    // version never levels: the inventory gives it no XP and XPInfo (the
    // game's mastery ledger) lists only the Warframe version, so it is not
    // masterable and must not show as "unmastered" (issue #92).
    if (e.productCategory === 'DrifterMelee') {
      if (i.name && !/\(Drifter\)$/.test(i.name)) i.name = `${i.name} (Drifter)`;
      i.masterable = false;
      i.mastered = false;
      i.max_mastery_xp = 0;
      i.drifter_version = true;
    }
    // Exalted weapons come with their Warframe and never earn mastery (wiki).
    if (e.productCategory === 'SpecialItems') {
      i.masterable = false;
      i.mastered = false;
      i.max_mastery_xp = 0;
      i.exalted_weapon = true;
      i.owned = ownedSpecialItems.has(i.unique_name);
    }
    // Not separate mastery items (real inventory: XPInfo lists only the other record).
    // TnDoppelgangerGrimoire is the story copy of the Grimoire (no blueprint; only the
    // crafted TnGrimoire earns mastery). TnBayonetMeleeWeapon is the Vinquibus rifle's
    // bayonet mode: same XP as the rifle, so it is hidden from the Weapons tab too.
    if (NO_MASTERY_WEAPON_RECORDS.has(i.unique_name)) {
      i.masterable = false;
      i.mastered = false;
      i.max_mastery_xp = 0;
      i.no_mastery = true;
      if (i.unique_name === '/Lotus/Weapons/Tenno/Bayonet/TnBayonetMeleeWeapon') i.alternate_mode = true;
    }
    const un = i.unique_name;
    const isKitgun = isKitgunPart(un);
    const isZaw = un.includes('ModularMelee') && !un.includes('Vandal') && !un.includes('Wraith') && !un.includes('Prisma');

    if (isKitgun) {
      // Only include finished assemblies or Chambers (mastery-providing parts)
      if (!un.endsWith('Part') || un.includes('/Barrel/') || un.includes('/Barrels/')) {
        i.category = 'kitguns';
        kitguns.push(i);
      }
    } else if (isZaw) {
      // Only include finished assemblies or Strikes (mastery-providing parts)
      if (!un.endsWith('Part') || un.includes('/Tip/') || un.includes('/Tips/')) {
        i.category = 'zaws';
        zaws.push(i);
      }
    } else {
      const bucket = getWeaponBucket(e, un);
      if (bucket === 'primary') {
        i.category = 'primary';
        i.weapon_type = 'primary';
        primary.push(i);
      } else if (bucket === 'secondary') {
        i.category = 'secondary';
        i.weapon_type = 'secondary';
        secondary.push(i);
      } else if (bucket === 'melee') {
        i.category = 'melee';
        i.weapon_type = 'melee';
        melee.push(i);
      }
    }
  });

  // EW is a fallback image table only: the Deimos Predasite/Vulpaphyla Antigen
  // and Mutagen parts live in ES with no icon/thumbnail, but DE's weapons export
  // carries their real StoreIcons art. resolveImage walks tables in order, so ES
  // still wins for every companion that already resolves from it.
  // Show codexSecret companions (including Prisma Shade) even when unowned.
  // Mark only unowned copies non-masterable to preserve the Robotics mastery
  // total without hiding real items. Owned copies keep their mastery rules.
  // Resolve MOAs/Hounds/Beasts to their real category up front (not the
  // generic 'companions' string), for the same reason Kitgun/Zaw parts get
  // an early resolver above: createItem's isModular/masterable gate and its
  // ownership computation both key off `category`, and only see the correct
  // rules if the real category is known before createItem runs, not after
  // (the reclassification loop below used to run entirely post-hoc, which
  // meant MOAs/Hounds never got the modular Gilded-only-mastery treatment
  // and their ownership matching used the wrong, non-modular code path -
  // this caused Vizier Predasite to show falsely OWNED, Fetch.exe Hound to
  // show falsely UNOWNED, and Balla/Plague Keewar Zaws to vanish from both
  // the Mastered and Unmastered filters. Mirrors the exact branch conditions
  // the reclassification loop below already used, just applied earlier).
  const resolveCompanionCategory = (e, un) => {
    if (e?.productCategory === 'Sentinels') return 'sentinels';
    if (un.includes('/Sentinels/MoaPets/')) return 'moas';
    if (un.includes('/Sentinels/ZanukaPets/')) return 'hounds';
    if (e?.productCategory === 'KubrowPets' || [
      '/Lotus/Powersuits/Khora/Kavat/KhoraKavatPowerSuit',
      '/Lotus/Powersuits/Khora/Kavat/KhoraPrimeKavatPowerSuit'
    ].includes(un)) return 'beasts';
    return 'companions';
  };
  const companionsRaw = processCategory(ES, resolveCompanionCategory, [ES], [ES, EW]);
  const sentinels = [], moas = [], hounds = [], beasts = [], robotics = [];

  companionsRaw.forEach(i => {
    const un = i.unique_name;
    const entry = ES[un];
    if (entry?.codexSecret && !ownedItems[un]) i.masterable = false;

    // Note: Venari and Venari Prime have productCategory 'SpecialItems' in ES
    // but the game DOES count them toward Kavat mastery. They are explicitly
    // added to beasts via the uniqueName check below (lines 750-751).

    if (entry?.productCategory === 'Sentinels') {
      const item = { ...i, category: 'sentinels' };
      sentinels.push(item);
      robotics.push(item);
    } else if (un.includes('/Sentinels/MoaPets/')) {
      const item = { ...i, category: 'moas' };
      moas.push(item);
      robotics.push(item);
    } else if (un.includes('/Sentinels/ZanukaPets/')) {
      const item = { ...i, category: 'hounds' };
      hounds.push(item);
      robotics.push(item);
    } else if (entry?.productCategory === 'KubrowPets' || [
      '/Lotus/Powersuits/Khora/Kavat/KhoraKavatPowerSuit',
      '/Lotus/Powersuits/Khora/Kavat/KhoraPrimeKavatPowerSuit'
    ].includes(un)) {
      const beast = { ...i, category: 'beasts' };
      // Fix name order: createItem produces "CustomName (BaseName)", we want "BaseName (CustomName)"
      const parenIdx = beast.name.indexOf(' (');
      if (parenIdx > 0 && beast.name.endsWith(')')) {
        const custom = beast.name.slice(0, parenIdx);
        const base = beast.name.slice(parenIdx + 2, -1);
        beast.name = `${base} (${custom})`;
        beast.ownedCustomName = custom;
      }
      // Deimos companions (Predasites + Vulpaphylas) require gilding through Son
      // before mastery is granted - identical rule to Kitguns/Zaws.
      if (un.includes('/Friendly/Pets/CreaturePets/')) {
        const rawInst = (ownedItems[un] ?? [])[0];
        // Gilding is indicated by having a non-empty Name in Details
        const hasName = rawInst?.Details?.Name && rawInst.Details.Name.length > 0;
        if (!hasName) {
          beast.mastery_xp = 0;
          beast.mastered = false;
        }
      }
      beasts.push(beast);
    }
  });

  // Show secret companion weapons too, preserving the unowned mastery total.
  const companion_weapons = processCategory(EW, 'companion_weapons', [EW], [EW], (e) => e.productCategory === 'SentinelWeapons');
  companion_weapons.forEach(i => {
    if (EW[i.unique_name]?.codexSecret && !ownedItems[i.unique_name]) i.masterable = false;
  });

  const archweapons = processCategory(EW, 'archweapons', [EW], [EW], (e) => ['SpaceGuns', 'SpaceMelee'].includes(e.productCategory))
    .map(i => { i.weapon_type = EW[i.unique_name].productCategory === 'SpaceGuns' ? 'archgun' : 'archmelee'; return i; });

  const necramechs = processCategory(EWf, 'necramechs', [EWf], [EWf], (e) => e.productCategory === 'MechSuits');

  const archwings = [], kdrives = [];
  Object.entries(EWf).filter(([, e]) => e.productCategory === 'SpaceSuits').forEach(([un]) => {
    (ownedItems[un] ?? [null]).forEach(inst => archwings.push({ ...createItem(un, 'archwings', [EWf], [EWf], inst), vehicle_type: 'archwing' }));
  });
  if (raw.Hoverboards) {
    raw.Hoverboards.forEach(h => {
      const components = resolveHoverboardComponents(h, dict, EW);
      // The deck/board is the mastery-granting part - find it by path, not position,
      // since ModularParts order varies and index 0 may be an engine (e.g. Hothead).
      const deckPart = (h.ModularParts ?? []).find(p => p.includes('Deck')) ?? h.ModularParts?.[0];
      const baseName = deckPart ? resolveName(deckPart, dict, locale, EW) : 'K-Drive';
      const image = deckPart ? resolveImage(deckPart, EW) : null;
      const customName = h.ItemName || h.CustomName || h.Details?.Name;
      const ownedCustomName = (typeof customName === 'string' && customName && !isLotusPath(customName) && customName !== baseName) ? customName : '';
      const displayName = ownedCustomName ? `${baseName} (${ownedCustomName})` : baseName;
      const item = createItem(deckPart || h.ItemType, 'kdrives', [EW], [EW], h);
      kdrives.push({ ...item, name: displayName, ownedCustomName, image: image || item.image, components, vehicle_type: 'kdrive' });
    });
  }

  // Supplement with unowned k-drive board types from EW
  const ownedDeckPaths = new Set(kdrives.map(k => k.unique_name));
  Object.keys(EW)
    .filter(k => k.includes('/Hoverboard/') && k.includes('Deck'))
    .forEach(deckPath => {
      if (ownedDeckPaths.has(deckPath)) return;
      const xp = xpMap[deckPath] ?? 0;
      const rank = calculateRank(xp, 'kdrives', deckPath);
      const mastery_xp = rank * 200;
      kdrives.push({
        unique_name: deckPath,
        name: resolveName(deckPath, dict, locale, EW),
        image: resolveImage(deckPath, EW),
        category: 'kdrives',
        xp, rank, mastery_xp,
        owned: xp > 0,
        mastered: mastery_xp >= 6000,
        vehicle_type: 'kdrive',
        components: [],
        ownedCustomName: '',
      });
    });

  const plexus = (raw.XPInfo ?? [])
    .filter(i => i.ItemType?.includes('/RailJack/DefaultHarness'))
    .map(i => ({ ...createItem(i.ItemType, 'plexus', [EW], [EW], i), name: 'Railjack Plexus' }));

  const landingCraftIcons = {
    DefaultShip: 'Liset',
    NoraShip: 'Nightwave',
    ZarimanShip: 'ZarimanShip',
  };
  const landing_craft = (raw.Ships ?? []).map((ship) => {
    const leaf = ship.ItemType?.split('/').pop() ?? '';
    const iconLeaf = landingCraftIcons[leaf] ?? leaf;
    const iconPath = `/Lotus/Interface/Icons/StoreIcons/PlayerShip/Ships/${iconLeaf}.png`;
    const hash = exports.ExportImages?.[iconPath]?.contentHash;
    return {
      unique_name: ship.ItemType,
      name: leaf === 'DefaultShip' ? 'Liset' : leaf === 'NoraShip' ? 'Nightwave' : leaf === 'ZarimanShip' ? 'Parallax' : nameFromPath(ship.ItemType),
      image: hash ? `asset-cache://content.warframe.com/PublicExport${iconPath}!${hash}` : `asset-cache://browse.wf${iconPath}`,
      category: 'landing_craft',
      quantity: ship.ItemCount ?? 1,
      owned: true,
    };
  });

  const intrinsics = [];
  if (raw.PlayerSkills) {
    const rjKeys = ['LPS_TACTICAL', 'LPS_PILOTING', 'LPS_ENGINEERING', 'LPS_GUNNERY', 'LPS_COMMAND'];
    const driftKeys = ['LPS_DRIFT_RIDING', 'LPS_DRIFT_COMBAT', 'LPS_DRIFT_OPPORTUNITY', 'LPS_DRIFT_ENDURANCE'];

    rjKeys.forEach(k => {
      const rank = raw.PlayerSkills[k] ?? 0;
      intrinsics.push({
        name: `Railjack ${k.replace('LPS_', '').charAt(0) + k.replace('LPS_', '').slice(1).toLowerCase()}`,
        rank: rank,
        mastery_xp: rank * 1500,
        category: 'intrinsics',
        owned: true,
        mastered: rank >= 10
      });
    });

    driftKeys.forEach(k => {
      const rank = raw.PlayerSkills[k] ?? 0;
      intrinsics.push({
        name: `Drifter ${k.replace('LPS_DRIFT_', '').charAt(0) + k.replace('LPS_DRIFT_', '').slice(1).toLowerCase()}`,
        rank: rank,
        mastery_xp: rank * 1500,
        category: 'intrinsics',
        owned: true,
        mastered: rank >= 10
      });
    });
  } else {
    const parseIntrinsicSet = (data, prefix) => {
      if (!data || typeof data !== 'object') return [];
      return Object.entries(data).map(([key, rank]) => ({
        name: `${prefix} ${key}`,
        rank: rank,
        mastery_xp: rank * 1500,
        category: 'intrinsics',
        owned: true,
        mastered: rank >= 10
      }));
    };
    intrinsics.push(...parseIntrinsicSet(raw.PlayerIntrinsics, 'Railjack'));
    intrinsics.push(...parseIntrinsicSet(raw.ParadoxIntrinsics, 'Drifter'));
  }

  const ERegs = exports.ExportRegions ?? {};
  const missionTags = new Set((raw.Missions ?? []).map(m => m.Tag));
  const spTags = new Set((raw.Missions ?? []).filter(m => m.Tier === 1).map(m => m.Tag));

  // nodeType 0 = mission nodes, nodeType 7 = junctions (1000 XP each)
  // masteryExp field on nodeType 0 is the direct mastery XP value for that node (0 means no mastery)
  const starchartNodes = Object.entries(ERegs)
    .filter(([, v]) => v.nodeType === 0)
    .map(([tag, v]) => ({
      tag,
      name: dict[v.name] || v.name?.split('/').pop() || tag,
      system: dict[v.systemName] || v.systemName?.split('/').pop() || '',
      mastery_xp: v.masteryExp ?? 0,   // direct mastery XP for this node (0 = not a mastery node)
      played: missionTags.has(tag),
      sp_played: spTags.has(tag),
    }));

  // Junction nodes (nodeType 7) each grant 1000 mastery XP once completed
  const junctionNodes = Object.entries(ERegs)
    .filter(([, v]) => v.nodeType === 7)
    .map(([tag, v]) => ({
      tag,
      name: dict[v.name] || v.name?.split('/').pop() || tag,
      system: dict[v.systemName] || v.systemName?.split('/').pop() || '',
      mastery_xp: 1000,
      played: missionTags.has(tag),
      sp_played: spTags.has(tag),
      isJunction: true,
    }));

  // Only count mastery-eligible nodes (masteryExp > 0 for missions, always for junctions)
  const masteryMissionNodes = starchartNodes.filter(n => n.mastery_xp > 0);
  const allMasteryNodes = [...masteryMissionNodes, ...junctionNodes];

  const starchart = {
    nodes: [...starchartNodes, ...junctionNodes],  // all for display purposes
    masteryNodes: allMasteryNodes,                         // only mastery-eligible
    total: allMasteryNodes.length,
    origin: allMasteryNodes.filter(n => n.played).length,
    steel_path: allMasteryNodes.filter(n => n.sp_played).length,
    origin_xp: allMasteryNodes.filter(n => n.played).reduce((s, n) => s + n.mastery_xp, 0),
    steel_path_xp: allMasteryNodes.filter(n => n.sp_played).reduce((s, n) => s + n.mastery_xp, 0),
  };

  const ampMasteryItems = {};
  // Pass 1: build prismPath → highest-XP amp custom name map
  const prismCustomNameMap = {};
  (raw.OperatorAmps ?? []).forEach(a => {
    if (a.ItemType?.includes('DrifterPistol')) return;
    const parts = a.ModularParts ?? [];
    const barrel = parts.find(p => p.toLowerCase().includes('barrel')) ?? parts[2] ?? parts[0];
    if (!barrel) return;
    const existing = prismCustomNameMap[barrel];
    const xp = a.XP ?? 0;
    if (!existing || xp > existing.xp) {
      prismCustomNameMap[barrel] = { xp, name: a.ItemName || a.CustomName || '' };
    }
  });

  (raw.OperatorAmps ?? []).forEach(a => {
    const un = a.ItemType;
    let mKey = '';
    let mName = '';
    let prismPath = '';

    if (un?.includes('DrifterPistol')) {
      mKey = un;
      mName = 'Sirocco';
      prismPath = un;
    } else {
      const parts = a.ModularParts ?? (a.UpgradeFingerprint ? (parseFP(a.UpgradeFingerprint)?.ModularParts ?? []) : []);
      // Prism (barrel) is the part whose path contains 'barrel' (case-insensitive)
      prismPath = parts.find(p => p.toLowerCase().includes('barrel')) ?? parts[2] ?? parts[0];

      if (prismPath) {
        mKey = prismPath;
        mName = resolveName(prismPath, dict, locale, EW);
        // Training amp barrel resolves to its internal name; normalise to "Mote Amp"
        if (un?.includes('TrainingAmp')) mName = 'Mote Amp';
      } else if (un?.includes('TrainingAmp')) {
        mKey = 'mote_amp';
        mName = 'Mote Amp';
        prismPath = 'mote_amp';
      }
    }

    if (!mKey) return;

    // Prefer XPInfo (per-prism mastery XP) over the individual amp's XP
    const xp = xpMap[prismPath] ?? a.XP ?? 0;
    const rank = calculateRank(xp, 'weapons', prismPath);
    // XPInfo is DE's per-prism lifetime mastery ledger: every other item the
    // app credits with mastery has an entry there. A prism with no XPInfo
    // entry has earned no mastery, so the `?? a.XP` fallback above (the
    // assembled amp's own affinity) must not be turned into mastery points.
    // The Mote Amp is the exception in practice - it's handed out pre-built
    // and never gilded, so it accumulates affinity on the amp instance and
    // never gets an XPInfo entry; crediting that fallback was inflating the
    // Mastery total by exactly 3,000. Per the wiki, the Mote Amp DOES earn
    // Mastery once gilded, "similar to other Amp Prisms" - at which point it
    // gets a real XPInfo entry and this check picks it up like any other amp.
    const mastery_xp = xpMap[prismPath] != null ? rank * 100 : 0;
    const owned = xp > 0;
    const mastered = mastery_xp >= 3000;
    const image = resolveImage(prismPath, EW) || resolveImage(un, EW, ER);
    const ownedCustomName = prismCustomNameMap[prismPath]?.name ?? '';

    if (!ampMasteryItems[mKey] || xp > (ampMasteryItems[mKey].xp ?? 0)) {
      ampMasteryItems[mKey] = {
        unique_name: mKey,
        name: ownedCustomName ? `${mName} (${ownedCustomName})` : mName,
        image, category: 'amps',
        xp, rank, mastery_xp, owned, mastered,
        ownedCustomName,
        components: resolveAmpComponents(a, dict, EW, ER),
      };
    }
  });

  // Supplement with any prisms from EW not yet seen in raw.OperatorAmps
  const siroccoPath = Object.keys(EW).find(k => k.toLowerCase().includes('drifterpistol'));
  [
    ...Object.keys(EW).filter(k => k.includes('OperatorAmplif') && k.toLowerCase().includes('barrel')),
    siroccoPath,
  ].filter(Boolean).forEach(prismPath => {
    if (ampMasteryItems[prismPath]) return; // already tracked from owned amps
    let mName = resolveName(prismPath, dict, locale, EW);
    if (prismPath.includes('SentAmpTraining')) mName = 'Mote Amp';
    if (prismPath.toLowerCase().includes('drifterpistol')) mName = 'Sirocco';
    const xp = xpMap[prismPath] ?? 0;
    const rank = calculateRank(xp, 'weapons', prismPath);
    const mastery_xp = rank * 100;
    ampMasteryItems[prismPath] = {
      unique_name: prismPath,
      name: mName,
      image: resolveImage(prismPath, EW),
      category: 'amps',
      xp, rank, mastery_xp,
      owned: xp > 0,
      mastered: mastery_xp >= 3000,
      ownedCustomName: '',
      components: [],
    };
  });

  const amps = Object.values(ampMasteryItems);

  const arcanes = [], mods = [];
  const rawUpgrades = raw.RawUpgrades ?? [];
  const upgrades = raw.Upgrades ?? [];
  // RawUpgrades is the stack-summary view (ItemCount), while Upgrades is the
  // per-instance view (ItemId/UpgradeFingerprint). When both contain an item
  // type, the raw summary is the aggregate duplicate of the detailed entries.
  // Keep raw-only types so stackable mods that have no individual records are
  // still shown.
  const detailedTypes = new Set(upgrades.map(u => u.ItemType).filter(Boolean));
  const modRecords = [
    ...upgrades,
    ...rawUpgrades.filter(u => !detailedTypes.has(u.ItemType)),
  ];
  modRecords.forEach(u => {
    const un = u.ItemType;
    if (!un || un.includes('Randomized') || un.includes('RandomMod')) return;
    // ExportModSet definitions (for example SpiderSetMod) describe a set's
    // aggregate bonuses; they are not collectible mods and have no card art.
    if (/\/Sets\/[^/]+\/[^/]+SetMod$/i.test(un)) return;

    // Skip mods that were removed from the game but still sit in inventories
    const REMOVED_MOD = new Set([
      'Swift Deth', 'Tn Cross Attack', 'Boom Stick', 'Warrior',
    ]);
    if (REMOVED_MOD.has(resolveName(un, dict, locale, EA, EM) || nameFromPath(un))) return;
    const isArcane = (un.includes('CosmeticEnhancers') && !un.includes('CosmeticEnhancers/Peculiars')) || un.includes('/Arcane/') || un.toLowerCase().includes('arcane');
    if (isArcane) {
      const arcEntry = EA[un]
      const arcFP = u.UpgradeFingerprint ? parseFP(u.UpgradeFingerprint) : null
      const arcRank = arcFP?.lvl ?? 0
      const arcRankLimit = arcEntry?.levelStats?.length ? arcEntry.levelStats.length - 1 : 5
      const arcDesc = resolveArcaneDesc(arcEntry?.levelStats, dict)
      const arcCat = detectArcaneCategory(un, resolveName(un, dict, locale, EA, EM) || nameFromPath(un))
      arcanes.push({
        unique_name: un,
        name: resolveName(un, dict, locale, EA, EM) || nameFromPath(un),
        image: resolveImage(un, EA, EM),
        category: 'Arcanes',
        arcaneType: arcCat,
        quantity: u.ItemCount ?? 1,
        rank: arcRank,
        max_rank: arcRankLimit,
        owned: true,
        rarity: (arcEntry?.rarity || '').toLowerCase(),
        icon: arcEntry?.icon ?? null,
        modFrame: 'Arcanes',
        description: arcDesc,
        levelStats: arcEntry?.levelStats ?? null,
      });
    } else {
      const mod = createItem(un, 'mods', [EM], [EM], u);
      const entry = EM[un];
      mod.rarity = entry?.rarity ?? '';
      mod.polarity = entry?.polarity ?? null;
      mod.compatName = entry?.compatName ?? null;
      mod.modFrame = detectModFrame(un, mod.rarity, mod.name);
      if (isFlawedMod(entry, originalUpgradesMap[un], un) && !/^Flawed /.test(mod.name)) mod.name = `Flawed ${mod.name}`;
      if (un.toLowerCase().includes('/fusers/')) mod.name = 'Legendary Fusion Core';
      const descLoctag = entry?.description ?? '';
      const rawDesc = typeof descLoctag === 'string' && descLoctag
        ? (isLotusPath(descLoctag)
            ? (dict[descLoctag] || dict['/' + descLoctag] || '')
            : descLoctag)
        : '';
      mod.description = rawDesc ? rawDesc.replace(/\|[^|]+\|/g, '').replace(/\\n/g, '\n').trim() : '';
      mod.levelStats = entry?.levelStats ?? null;
      mod.category = extractModCategory(entry?.type, un, entry);
      mod.isExilus = isModExilus(un, entry, originalUpgradesMap[un]);
      mod.baseDrain = entry?.baseDrain ?? null;
      mod.icon = entry?.icon ?? null;
      if (!mod.icon && exports.PeelyPixMap?.[un]) {
        mod.icon = exports.PeelyPixMap[un];
      }
      if (exports.PeelyPixNames?.[un]) {
        const ppn = exports.PeelyPixNames[un];
        const stickerPath = exports.PeelyPixMap?.[un];
        const stickerHash = stickerPath && exports.ExportImages?.[stickerPath]?.contentHash;
        mod.name = ppn.name;
        mod.description = ppn.description;
        mod.image = stickerPath
          ? stickerHash
            ? `asset-cache://content.warframe.com/PublicExport${stickerPath}!${stickerHash}`
            : `asset-cache://browse.wf${stickerPath}`
          : mod.image;
        mod._isSticker = true;
      }
      let modSet = entry?.modSet;
      if (!modSet) {
        const m = un.match(/\/Lotus\/Upgrades\/Mods\/Sets\/([^/]+)\//);
        if (m) modSet = `/Lotus/Upgrades/Mods/Sets/${m[1]}/${m[1]}SetMod`;
      }
      mod.modSet = modSet ?? null;
      if (!mod.description && (mod.name === 'Scan Aquatic Lifeforms' || un.includes('/LocateCreaturesMod'))) {
        mod.description = 'Reveals hotspots within 100m and applies Luminous Dye to fish within 40m.';
      }
      mods.push(mod);
    }
  });

  const canonicalUniqueName = (un) => un?.replace('/StoreItems/', '/') ?? un;

  // Build the complete Mods catalog from the export, then overlay the richer
  // owned records parsed above. This keeps unowned cards searchable while
  // preserving owned rank, quantity, forma, and fingerprint data.
  const acquisitionModsByKey = new Map();
  for (const item of exports.AcquisitionItems ?? []) {
    const un = item?.uniqueName;
    if (!un || (!un.includes('/Upgrades/Mods/') && !un.includes('AugmentCard'))) continue;
    if (!item.wikiAvailable && !(item.drops?.length > 0)) continue;
    acquisitionModsByKey.set(canonicalUniqueName(un), item);
  }
  const ownedModsByKey = new Map();
  for (const mod of mods) {
    const key = canonicalUniqueName(mod.unique_name);
    const previous = ownedModsByKey.get(key);
    if (!previous || (mod.quantity ?? 0) > (previous.quantity ?? 0) || (mod.rank ?? 0) > (previous.rank ?? 0)) {
      ownedModsByKey.set(key, mod);
    }
  }
  const modsByName = new Map();
  for (const [un, entry] of Object.entries(EM)) {
    if (!un || un.includes('Randomized') || un.includes('RandomMod')) continue;
    if (/\/Sets\/[^/]+\/[^/]+SetMod$/i.test(un)) continue;
    // Stickers are catalogued separately as Peely Pix. Do not duplicate them
    // in the Mods catalog where they render with a mod frame.
    if (exports.PeelyPixNames?.[un]) continue;
    const isArcane = (un.includes('CosmeticEnhancers') && !un.includes('CosmeticEnhancers/Peculiars')) || un.includes('/Arcane/') || un.toLowerCase().includes('arcane');
    if (isArcane) continue;
    const owned = ownedModsByKey.get(canonicalUniqueName(un));
    // DE's export retains hidden, unreleased, and removed mod definitions so
    // old clients can decode them. They are not obtainable catalog items and
    // must not appear as unowned cards with a fake Wiki fallback. Keep owned
    // copies visible so inventory data is never silently discarded.
    const UNOBTAINABLE_UNOWNED_MODS = new Set([
      '/Lotus/Powersuits/Banshee/SonarPvPAugmentCard',
      '/Lotus/Upgrades/Mods/Sentinel/Kubrow/ChargerFinisherMod',
      '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponCritChanceModExpert',
      '/Lotus/Upgrades/Mods/Rifle/Expert/SniperReloadDamageModExpert',
      '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingWeaponElectricityDamageModExpert',
      '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarShieldRechargeRateModExpert',
      '/Lotus/Upgrades/Mods/Syndicate/BallisticaMod',
    ]);
    // DE's Primed-tier variant of a mod reuses the base mod's old
    // difficulty-variant internal path convention (.../Expert) and marks the
    // definition excludeFromCodex/codexSecret so the in-game Codex doesn't
    // show it as a separate entry from the base mod's card - but it IS a
    // real, separately purchasable item. Confirmed via wiki: Primed
    // Combustion Rounds (introduced Hotfix 42.0.11, 2026-05-14) is a current
    // Baro Ki'Teer offering, not unreleased/hidden/removed content, so the
    // blanket excludeFromCodex skip below would otherwise wrongly hide it
    // from the unowned catalog. Verified individually, not pattern-guessed -
    // add further entries here only after the same wiki-level confirmation.
    const VERIFIED_REAL_DESPITE_EXCLUDE_FROM_CODEX = new Set([
      '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingWeaponFireDamageModExpert', // Primed Combustion Rounds
      '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingWeaponFreezeDamageModExpert', // Primed Polar Magazine (Hotfix 43.5.4, 2026-08-19)
    ]);
    const isEmptyArtifactPlaceholder = entry?.name === '/Lotus/Language/Items/EmptyArtifact' && entry?.excludeFromCodex === true;
    // DE keeps legacy Conclave/K-Drive definitions in the export so old
    // inventory records can still be decoded, but explicitly marks them as
    // outside the Codex. Do not manufacture unowned catalog cards for any
    // such definition; preserve a card only when the player actually owns it.
    if (!owned && (entry?.excludeFromCodex === true || UNOBTAINABLE_UNOWNED_MODS.has(canonicalUniqueName(un)) || isEmptyArtifactPlaceholder) &&
        !VERIFIED_REAL_DESPITE_EXCLUDE_FROM_CODEX.has(canonicalUniqueName(un))) continue;
    // The acquisition dataset is for enrichment (how-to-get info) below)
    // only - it must never gate whether a mod appears in the browsable
    // catalog at all. Its coverage is thin for whole categories (Stance,
    // Exilus, etc.), and gating on it silently dropped every unowned mod
    // in those categories from the list entirely.
    const acquisition = acquisitionModsByKey.get(canonicalUniqueName(un));
    const mod = owned ? { ...owned } : createItem(un, 'mods', [EM], [EM]);
    const name = mod.name || nameFromPath(un);
    if (!name || isLotusPath(name)) {
      if (!owned) continue;
    }
    mod.rarity = entry?.rarity ?? mod.rarity ?? '';
    mod.polarity = entry?.polarity ?? mod.polarity ?? null;
    mod.compatName = entry?.compatName ?? mod.compatName ?? null;
    mod.modFrame = mod.modFrame || detectModFrame(un, mod.rarity, name);
    if (isFlawedMod(entry, originalUpgradesMap[un], un) && !/^Flawed /.test(mod.name)) mod.name = `Flawed ${mod.name}`;
    if (un.toLowerCase().includes('/fusers/')) mod.name = 'Legendary Fusion Core';
    const descLoctag = entry?.description ?? '';
    const rawDesc = typeof descLoctag === 'string' && descLoctag
      ? (isLotusPath(descLoctag)
          ? (dict[descLoctag] || dict['/' + descLoctag] || '')
          : descLoctag)
      : '';
    if (!mod.description) mod.description = rawDesc ? rawDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').replace(/\\n/g, '\n').trim() : '';
    mod.levelStats = entry?.levelStats ?? mod.levelStats ?? null;
    mod.category = extractModCategory(entry?.type, un, entry) || mod.category || 'mods';
    mod.isExilus = isModExilus(un, entry, originalUpgradesMap[un]) || mod.isExilus || false;
    mod.baseDrain = entry?.baseDrain ?? mod.baseDrain ?? null;
    mod.icon = entry?.icon ?? mod.icon ?? null;
    if (!mod.image) mod.image = resolveImage(un, EM);
    mod.owned = !!owned;
    mod.quantity = owned?.quantity ?? 0;
    mod.unique_name = un;
    if (exports.PeelyPixNames?.[un]) {
      const ppn = exports.PeelyPixNames[un];
      const stickerPath = exports.PeelyPixMap?.[un];
      const stickerHash = stickerPath && exports.ExportImages?.[stickerPath]?.contentHash;
      mod.name = ppn.name;
      mod.description = ppn.description;
      mod.image = stickerPath
        ? stickerHash
          ? `asset-cache://content.warframe.com/PublicExport${stickerPath}!${stickerHash}`
          : `asset-cache://browse.wf${stickerPath}`
        : mod.image;
      mod._isSticker = true;
    }
    mod._acquisitionWikiAvailable = acquisition?.wikiAvailable === true;
    const nameKey = mod.name?.trim().toLowerCase();
    if (!nameKey) {
      if (owned) modsByName.set(canonicalUniqueName(un), mod);
      continue;
    }
    const existing = modsByName.get(nameKey);
    const shouldReplace = !existing ||
      (!existing.owned && mod.owned) ||
      (!existing.image && mod.image) ||
      (!existing._acquisitionWikiAvailable && mod._acquisitionWikiAvailable);
    if (shouldReplace) modsByName.set(nameKey, mod);
  }
  for (const [key, mod] of ownedModsByKey) {
    const nameKey = mod.name?.trim().toLowerCase();
    if (!nameKey) continue;
    const existing = modsByName.get(nameKey);
    if (!existing || !existing.owned || (!existing.image && mod.image)) {
      modsByName.set(nameKey, { ...mod, owned: true });
    }
  }
  const mods_catalog = Array.from(modsByName.values());

  const ownedArcaneMap = new Map();
  const ownedArcaneNameMap = new Map();
  for (const arcane of arcanes) {
    const key = canonicalUniqueName(arcane.unique_name);
    const current = ownedArcaneMap.get(key) ?? { quantity: 0, rank: 0 };
    current.quantity += arcane.quantity ?? 1;
    current.rank = Math.max(current.rank, arcane.rank ?? 0);
    ownedArcaneMap.set(key, current);
    const nameKey = arcane.name?.toLowerCase();
    if (nameKey) {
      const named = ownedArcaneNameMap.get(nameKey) ?? { quantity: 0, rank: 0 };
      named.quantity += arcane.quantity ?? 1;
      named.rank = Math.max(named.rank, arcane.rank ?? 0);
      ownedArcaneNameMap.set(nameKey, named);
    }
  }
  const RETIRED_UNOWNED_ARCANES = new Set([
    'arcane protection', 'arcane liquid', 'arcane shield', 'arcane detoxifier',
    'arcane defense', 'arcane temperance', 'arcane survival',
  ]);
  const arcanesByName = new Map();
  for (const [un, entry] of Object.entries(EAOrig)) {
    const name = resolveName(un, dict, locale, EAOrig, EA, EM) || nameFromPath(un);
    const nameKey = name.toLowerCase();
    const owned = ownedArcaneMap.get(canonicalUniqueName(un))
      ?? ownedArcaneNameMap.get(nameKey)
      ?? { quantity: 0, rank: 0 };
    // Only the known retired entries are excluded when unowned. Acquisition
    // coverage can lag current Arcanes and must not decide catalog visibility.
    if (RETIRED_UNOWNED_ARCANES.has(nameKey) && !owned.quantity) continue;
    // Listener/helper entries such as Steadfast's four ability listeners have
    // no level data and are not standalone Arcanes.
    if (!entry?.levelStats?.length && !owned.quantity) continue;
    const candidate = {
      unique_name: un,
      name,
      image: resolveImage(un, EAOrig, EA, EM),
      category: 'Arcanes',
      arcaneType: detectArcaneCategory(un, name),
      quantity: owned.quantity,
      rank: owned.rank,
      max_rank: entry?.levelStats?.length ? entry.levelStats.length - 1 : 5,
      owned: owned.quantity > 0,
      rarity: (entry?.rarity || '').toLowerCase(),
      icon: entry?.icon ?? null,
      modFrame: 'Arcanes',
      description: resolveArcaneDesc(entry?.levelStats, dict),
      levelStats: entry?.levelStats ?? null,
    };
    const existing = arcanesByName.get(nameKey);
    if (!existing || (!existing.owned && candidate.owned) || (!existing.description && candidate.description)) {
      arcanesByName.set(nameKey, candidate);
    }
  }
  const arcanes_catalog = Array.from(arcanesByName.values());

  const ownedPeelyMap = new Map(mods.filter(m => m._isSticker).map(m => [m.unique_name, m]));
  const peely_pix = Object.entries(exports.PeelyPixNames ?? {}).map(([un, data]) => {
    const owned = ownedPeelyMap.get(un);
    const stickerPath = exports.PeelyPixMap?.[un];
    const stickerHash = stickerPath && exports.ExportImages?.[stickerPath]?.contentHash;
    return {
      unique_name: un,
      name: data.name,
      description: data.description,
      image: stickerPath
        ? stickerHash
          ? `asset-cache://content.warframe.com/PublicExport${stickerPath}!${stickerHash}`
          : `asset-cache://browse.wf${stickerPath}`
        : owned?.image ?? null,
      category: 'peely_pix',
      quantity: owned?.quantity ?? 0,
      owned: !!owned,
      _isSticker: true,
    };
  });

  const canonicalConsumableName = (un) => canonicalUniqueName(un
    ?.replace('GuildGlyphConsumableNoCharges', 'GlyphConsumable')
    ?.replace('GlyphConsumableNoCharges', 'GlyphConsumable'));
  const consumables = (raw.Consumables ?? []).map(c => {
    const cUn = c.ItemType;
    // Guild glyph consumables share the regular glyph prism export entry
    // (inventory paths carry a "Guild" prefix the export table lacks)
    const lookupUn = canonicalConsumableName(cUn);
    const cEntry = EGear[lookupUn];
    const cDescLoctag = cEntry?.description ?? '';
    const cRawDesc = cDescLoctag ? (dict[cDescLoctag] || dict['/' + cDescLoctag] || '') : '';
    const cDescription = cRawDesc ? cRawDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim() : '';
    return {
      unique_name: cUn,
      name: resolveName(lookupUn, dict, locale, EGear, ER, ERecipe) || nameFromPath(cUn),
      description: cDescription,
      image: resolveImage(lookupUn, EGear, ER, ERecipe),
      category: 'consumables',
      quantity: c.ItemCount ?? 1,
      owned: true
    };
  });

  const ownedConsumableMap = new Map(consumables.map(item => [canonicalConsumableName(item.unique_name), item]));
  // A crafted consumable is considered owned when its blueprint is owned, even
  // if the crafted item itself is not currently in the inventory. This is how
  // the Foundry represents items such as the Nightfall Apothic.
  for (const recipe of raw.Recipes ?? []) {
    const recipeKey = canonicalUniqueName(recipe.ItemType);
    const recipeEntry = ERecipe[recipeKey] ?? ERecipe[recipe.ItemType];
    const resultType = recipeEntry?.resultType;
    if (!resultType || !EGearOrig[resultType]) continue;
    const existing = ownedConsumableMap.get(canonicalUniqueName(resultType));
    ownedConsumableMap.set(canonicalUniqueName(resultType), {
      ...(existing ?? {}),
      unique_name: resultType,
      quantity: (existing?.quantity ?? 0) + (recipe.ItemCount ?? 1),
      owned: true,
      blueprintOwned: true,
    });
  }
  const consumablesByName = new Map();
  // Two game records can share a name (e.g. Squad Health Restore (Small)); keep the one the Foundry recipes build.
  const recipeResultTypes = new Set(Object.values(ERecipe).map(r => r?.resultType).filter(Boolean));
  for (const [un, entry] of Object.entries(EGearOrig)) {
    const owned = ownedConsumableMap.get(canonicalConsumableName(un));
    const name = resolveName(un, dict, locale, EGearOrig, EGear, ER, ERecipe) || nameFromPath(un);
    const descLoctag = entry?.description ?? '';
    const description = isLotusPath(descLoctag)
      ? (dict[descLoctag] || dict['/' + descLoctag] || '')
      : (typeof descLoctag === 'string' ? descLoctag : '');
    // Omni is auto-granted on Archwing quest completion and never appears in
    // raw.Consumables (it's not purchased/crafted with charges like normal
    // gear) - the normal ownership check above would show it as permanently
    // "Unowned" for every player regardless of quest state. Its real
    // ownership signal is the account-wide ArchwingEnabled flag.
    const isOmni = un === '/Lotus/Types/Restoratives/Consumable/RepairTool';
    // Railjack Recall is the same situation - it's part of owning a Railjack
    // (not something purchased/crafted with charges), so it never appears in
    // raw.Consumables either. Its real ownership signal is having at least
    // one entry in raw.CrewShips (the player's owned Railjack).
    const isRailjackRecall = un === '/Lotus/Types/Restoratives/Consumable/RecallToRailjack';
    const hasRailjack = Array.isArray(raw.CrewShips) && raw.CrewShips.length > 0;
    const reallyOwned = isOmni ? (!!owned || raw.ArchwingEnabled === true)
      : isRailjackRecall ? (!!owned || hasRailjack)
      : !!owned;
    const candidate = {
      unique_name: un,
      name,
      description: description.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim(),
      image: resolveImage(un, EGearOrig, EGear, ER, ERecipe),
      category: 'consumables',
      quantity: owned?.quantity ?? (reallyOwned ? 1 : 0),
      owned: reallyOwned,
      blueprintOwned: !!owned?.blueprintOwned,
    };
    const nameKey = name.toLowerCase();
    const existing = consumablesByName.get(nameKey);
    const prefersCandidate = !existing?.owned && !candidate.owned
      && !recipeResultTypes.has(existing?.unique_name) && recipeResultTypes.has(candidate.unique_name);
    if (!existing || (!existing.owned && candidate.owned) || prefersCandidate || (existing.unique_name.endsWith('NoCharges') && !candidate.unique_name.endsWith('NoCharges'))) {
      consumablesByName.set(nameKey, candidate);
    }
  }
  const consumables_catalog = Array.from(consumablesByName.values());

  // TASK-181 (owner-approved 2026-12-07): the Baro Void-Signal key is sold by
  // Baro Ki'Teer and is never a recipe result or ingredient, so the ExportKeys
  // catalog never reaches the Inventory (EKeys above is used for names only).
  // This single key is the one approved exception; do not extend it to the
  // other ExportKeys entries.
  // TASK-183 (owner-approved 2026-12-07): Enter Nihil's Oubliette (bought with
  // Nightwave Creds) is the second approved key; TASK-184 (2026-12-07) adds the Abyssal Beacon and the three Grendel Locators. Pictures are named by the wiki's
  // key data page; the game's export has none.
  const approvedKeys = [
    { path: '/Lotus/Types/Keys/WeeklyMissions/BaroWeeklyMission', image: 'asset-cache://browse.wf/wiki/BaroVoid-Signal.png' },
    { path: '/Lotus/Types/Keys/Nightwave/GlassmakerBossFightKey', image: 'asset-cache://browse.wf/wiki/EnterNihilsOubliette.png' },
    { path: '/Lotus/Types/Keys/SyndicateCacheHuntBaseKeyItem', image: 'asset-cache://browse.wf/wiki/AbyssalBeacon.png' },
    { path: '/Lotus/Types/Keys/GrendelKeyA', image: 'asset-cache://browse.wf/wiki/GrendelChassisLocator.png' },
    { path: '/Lotus/Types/Keys/GrendelKeyB', image: 'asset-cache://browse.wf/wiki/GrendelNeuropticsLocator.png' },
    { path: '/Lotus/Types/Keys/GrendelKeyC', image: 'asset-cache://browse.wf/wiki/GrendelSystemsLocator.png' },
  ];
  for (const approved of approvedKeys) {
    const keyPath = approved.path;
    const keyCount = (raw.Keys ?? [])
      .filter(k => k.ItemType === keyPath)
      .reduce((sum, k) => sum + (k.ItemCount ?? 1), 0);
    const keyDescLoctag = EKeys[keyPath]?.description ?? '';
    const keyDesc = keyDescLoctag
      ? (dict[keyDescLoctag] || dict['/' + keyDescLoctag] || '')
      : '';
    consumables_catalog.push({
      unique_name: keyPath,
      name: resolveName(keyPath, dict, locale, EKeys) || nameFromPath(keyPath),
      description: keyDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim(),
      image: approved.image,
      category: 'consumables',
      quantity: keyCount,
      owned: keyCount > 0,
    });
  }

  // "Appearance" Foundry category: craftable armor sets/attachments and
  // sentinel masks under /Upgrades/Skins/ that have a real build recipe -
  // never surfaced as a Foundry tab before (GitHub issue #109, Fix Group E).
  // Default Warframe/weapon skins (DE's alwaysAvailable flag, see Cosmetics
  // screen) live under this same export path but have no recipe at all, so
  // they're naturally excluded by Foundry's existing `if (!recipe) continue`
  // gate without needing a separate filter here - this catalog intentionally
  // includes every /Upgrades/Skins/ entry, not just the 281 known-craftable
  // ones, for the same reason consumables_catalog includes every Gear entry.
  // Ownership isn't tracked in any of the per-category raw arrays used for
  // ownedItems above (weapons/warframes/companions) - cosmetics use their own
  // raw buckets, same ones the Cosmetics screen's ownedUniqueNames() reads.
  const ownedAppearanceKeys = new Set();
  for (const bucket of ['WeaponSkins', 'FlavourItems', 'MiscItems', 'ShipDecorations']) {
    for (const entry of raw[bucket] ?? []) {
      const key = canonicalUniqueName(entry?.ItemType)?.toLowerCase();
      if (key) ownedAppearanceKeys.add(key);
    }
  }
  const appearance_catalog = [];
  for (const [un, entry] of Object.entries(ECustOrig)) {
    if (!un.startsWith('/Lotus/Upgrades/Skins/')) continue;
    const isOwned = ownedAppearanceKeys.has(canonicalUniqueName(un).toLowerCase());
    const name = resolveName(un, dict, locale, ECustOrig, ECust, ER, ERecipe) || entry?.name || nameFromPath(un);
    if (!name) continue;
    appearance_catalog.push({
      unique_name: un,
      name,
      image: resolveImage(un, ECustOrig, ECust, ER, ERecipe),
      category: 'appearance',
      owned: isOwned,
      quantity: isOwned ? 1 : 0,
    });
  }

  const landingCraftCatalog = [
    [['DefaultShip', 'LisetShip', 'Liset'], 'Liset', 'Liset'],
    // The first alias is the unique name used for an unowned craft, so it must be
    // DE's real ID (ExportResources: BlueSkyShip, InsectShip, GyroscopeShip).
    [['BlueSkyShip', 'ScimitarShip', 'Scimitar'], 'Scimitar', 'Scimitar'],
    [['InsectShip', 'MantisShip', 'MantysShip', 'Mantis'], 'Mantis', 'Mantis'],
    [['GyroscopeShip', 'XiphosShip', 'Gyroscope', 'Xiphos'], 'Xiphos', 'Xiphos'],
    [['ZarimanShip', 'ParallaxShip', 'Parallax'], 'Parallax', 'ZarimanShip'],
    [['GrineerShip', 'SkautShip', 'Skaut'], 'Skaut', 'GrineerShip'],
    [['NoraShip', 'NightwaveShip', 'Nightwave'], 'Nightwave', 'Nightwave'],
  ];
  const rawShips = raw.Ships ?? [];
  const landing_craft_catalog = landingCraftCatalog.map(([aliases, name, iconLeaf]) => {
    const owned = rawShips.find(ship => {
      const leaf = ship.ItemType?.split('/').pop();
      return aliases.includes(leaf) || aliases.some(a => ship.ItemType?.includes(a));
    });
    const un = owned?.ItemType ?? `/Lotus/Types/Items/Ships/${aliases[0]}`;
    const iconPath = `/Lotus/Interface/Icons/StoreIcons/PlayerShip/Ships/${iconLeaf}.png`;
    const hash = exports.ExportImages?.[iconPath]?.contentHash;
    return {
      unique_name: un,
      name,
      image: hash ? `asset-cache://content.warframe.com/PublicExport${iconPath}!${hash}` : `asset-cache://browse.wf${iconPath}`,
      category: 'landing_craft',
      quantity: owned ? 1 : 0,
      owned: !!owned,
    };
  });

  const resources = [], components = [], songItems = [], prime_parts = [], parts = [], primeSets = {};

  // Build owned items map for quick lookup (for prime sets)
  const primeItemCounts = new Map();
  for (const item of (raw.MiscItems ?? [])) {
    const un = item.ItemType ?? '';
    if (un.includes('/Projections/') || un.includes('/Upgrades/Relic/')) continue;
    primeItemCounts.set(un, item.ItemCount ?? 1);
  }
  for (const item of (raw.Recipes ?? [])) {
    const un = item.ItemType ?? '';
    primeItemCounts.set(un, item.ItemCount ?? 1);
  }

  const primeComponentAliases = new Map();
  for (const [recipeKey, recipe] of Object.entries(ERecipe ?? {})) {
    if (!recipe?.resultType) continue;
    const recipeIdentity = recipe.uniqueName || recipeKey;
    if (/Blueprint$/i.test(recipeIdentity)) primeComponentAliases.set(recipe.resultType, recipeIdentity);
  }

  // Find all prime weapon/warframe recipes and build sets
  const seenPrimeSets = new Set();
  for (const [bpKey, recipe] of Object.entries(ERecipe ?? {})) {
    if (!recipe?.resultType) continue;
    const resultName = resolveName(recipe.resultType, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys);

    // Check if this is a prime item (but not a component blueprint)
    if (!/Prime$/i.test(resultName)) continue;
    if (bpKey.includes('HelmetBlueprint') || bpKey.includes('ChassisBlueprint') ||
      bpKey.includes('SystemsBlueprint') || bpKey.includes('HarnessBlueprint') ||
      bpKey.includes('WingsBlueprint') || bpKey.includes('BarrelBlueprint') ||
      bpKey.includes('ReceiverBlueprint') || bpKey.includes('StockBlueprint') ||
      bpKey.includes('BladeBlueprint') || bpKey.includes('HandleBlueprint') ||
      bpKey.includes('LinkBlueprint') || bpKey.includes('NeuropticsBlueprint') ||
      bpKey.includes('CarapaceBlueprint') || bpKey.includes('CerebrumBlueprint')) continue;

    const baseName = resultName;
    if (seenPrimeSets.has(baseName)) continue;
    seenPrimeSets.add(baseName);

    const setParts = [];
    let ownedCount = 0;
    let totalCount = 0;

    // Use the result item's image (parent item) not a component's image
    const parentImage = resolveImage(recipe.resultType, EW, EWf, ER, ES, primeSetBundleImages);

    // Add the main item blueprint (always include, even if not owned)
    const bpQty = primeItemCounts.get(bpKey) ?? 0;
    setParts.push({ unique_name: bpKey, name: resultName + (BLUEPRINT_SUFFIX[locale] ?? ' Blueprint'), image: parentImage, quantity: bpQty, owned: bpQty > 0, isBlueprint: true, ducats: ERecipe?.[bpKey]?.primeSellingPrice || ER?.[bpKey]?.primeSellingPrice || 0 });
    if (bpQty > 0) ownedCount += 1;
    totalCount += 1;

    // Add prime components from recipe ingredients (exclude resources like orokin cells).
    // PRIME_PART_PATH_RE is module-scoped (see top of file).
    const isPrimeComponent = (itemType) => PRIME_PART_PATH_RE.test(itemType.split('/').pop());
    const canonicalIngredient = (itemType) => itemType?.replace('/StoreItems/', '/') ?? itemType;
    const weaponByUniqueName = new Map(
      [...primary, ...secondary, ...melee].map((item) => [canonicalIngredient(item.unique_name), item])
    );
    const weaponByName = new Map(
      [...primary, ...secondary, ...melee]
        .filter((item) => item.owned || (item.quantity ?? 0) > 0)
        .map((item) => [item.name?.toLowerCase(), item])
    );
    const isPrimeWeaponIngredient = (itemType, itemName) => {
      const weapon = EW[itemType] || EW[canonicalIngredient(itemType)];
      return Boolean(weapon && /Prime/i.test(`${itemType} ${itemName ?? ''}`));
    };
    const ingredientMap = new Map();
    for (const ing of (recipe.ingredients ?? [])) {
      const ingName = resolveName(ing.ItemType, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys);
      if (!isPrimeComponent(ing.ItemType) && !isPrimeWeaponIngredient(ing.ItemType, ingName)) continue;
      const key = ing.ItemType;
      if (ingredientMap.has(key)) {
        ingredientMap.get(key).need += ing.ItemCount ?? 1;
      } else {
        ingredientMap.set(key, { ItemType: key, name: ingName, image: resolveImage(key, EW, ER, ERel, primeSetBundleImages), need: ing.ItemCount ?? 1, isWeapon: isPrimeWeaponIngredient(ing.ItemType, ingName) });
      }
    }
    for (const [, data] of ingredientMap) {
      let craftedQty = 0, bpQty = 0;
      if (data.isWeapon) {
        const ownedWeapon = weaponByUniqueName.get(canonicalIngredient(data.ItemType))
          || weaponByName.get(data.name?.toLowerCase());
        bpQty = ownedWeapon?.quantity ?? 0;
        setParts.push({ unique_name: data.ItemType, name: data.name, image: data.image, quantity: bpQty, owned: bpQty > 0, need: data.need, ducats: EW[data.ItemType]?.primeSellingPrice || 0 });
        if (bpQty > 0) ownedCount += 1;
      } else if (data.ItemType.includes('Component')) {
        const bpKey = data.ItemType.replace('Component', 'Blueprint');
        craftedQty = primeItemCounts.get(data.ItemType) ?? 0;
        bpQty = primeItemCounts.get(bpKey) ?? 0;
        if (bpQty === 0) {
          const aliasKey = primeComponentAliases.get(data.ItemType);
          if (aliasKey) bpQty = primeItemCounts.get(aliasKey) ?? 0;
        }
        setParts.push({ unique_name: data.ItemType, name: data.name, image: data.image, quantity: bpQty, crafted: craftedQty, owned: bpQty > 0 || craftedQty > 0, need: data.need, ducats: ERecipe[data.ItemType]?.primeSellingPrice || ER[data.ItemType]?.primeSellingPrice || EW[data.ItemType]?.primeSellingPrice || 0 });
        if (bpQty > 0 || craftedQty > 0) ownedCount += 1;
      } else {
        bpQty = primeItemCounts.get(data.ItemType) ?? 0;
        setParts.push({ unique_name: data.ItemType, name: data.name, image: data.image, quantity: bpQty, owned: bpQty > 0, need: data.need, ducats: ERecipe[data.ItemType]?.primeSellingPrice || ER[data.ItemType]?.primeSellingPrice || EW[data.ItemType]?.primeSellingPrice || 0 });
        if (bpQty > 0) ownedCount += 1;
      }
      totalCount += 1;
    }

    if (setParts.length > 0) {
      const quantityOwned = setParts.reduce((sum, p) => sum + (p.quantity || 0) + (p.crafted || 0), 0);
      const ownedPartTypes = ownedCount;
      const isBaseMastered = (
        warframes.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        primary.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        secondary.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        melee.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        sentinels.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        beasts.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        archwings.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        archweapons.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        necramechs.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered) ||
        amps.some(w => (w.name === baseName || w.name === baseName + " Prime") && w.mastered)
      );

      primeSets[baseName] = {
        name: baseName,
        parts: setParts,
        ownedCount: ownedPartTypes,
        ownedPartTypes,
        quantityOwned,
        totalCount,
        image: parentImage,
        setPath: recipe.resultType,
        mastered: isBaseMastered
      };
      // Also add individual parts to prime_parts array with parent mastery status.
      // Was gated behind `if (p.owned)` - an unowned Prime component never
      // got added to this array at all, meaning it was completely absent
      // from the general "ALL" inventory search/list, not just shown as
      // unowned. For a frame with zero owned parts (e.g. Citrine Prime with
      // relics but no built components), that meant NONE of its parts were
      // searchable or listed anywhere outside the Prime Sets tab - matching
      // exactly what was reported live ("the items were never there").
      // Existence and ownership are two different facts; every part should
      // always exist here, with p.owned (already correctly set on each
      // entry) reflecting the real ownership state per item.
      setParts.forEach(p => {
        const parent = [
          ...warframes, ...primary, ...secondary, ...melee, ...sentinels,
          ...beasts, ...archwings, ...archweapons, ...necramechs, ...amps,
        ].find((item) => item.name === baseName || item.name === `${baseName} Prime`);
        prime_parts.push({
          ...p,
          ...(p.crafted !== undefined ? { blueprint_quantity: p.quantity, quantity: p.crafted } : {}),
          setName: baseName,
          category: 'prime_parts',
          mastered: isBaseMastered,
          ...(parent && Object.hasOwn(parent, 'masterable') ? { masterable: parent.masterable } : {}),
        });
      });
    }
  }

  // Non-Prime equipment parts are real inventory identities, but they are
  // represented in DE's profile as either a recipe blueprint (raw.Recipes)
  // or a crafted component (raw.MiscItems). Keep them separate from the
  // existing resource/components buckets: those buckets have consumers with
  // deliberately different semantics. The parent equipment tables are the
  // authoritative scope here; this avoids turning every fish/trophy recipe
  // into an equipment part while still covering Warframes, weapons, and
  // companions.
  const primePartUniqueNames = new Set(
    Object.values(primeSets).flatMap((set) => (set.parts ?? []).map((part) => part.unique_name))
  );
  const equipmentByUniqueName = new Map([
    ...warframes, ...primary, ...secondary, ...melee, ...kitguns, ...zaws,
    ...sentinels, ...moas, ...hounds, ...beasts, ...companion_weapons,
    ...archweapons, ...necramechs, ...archwings, ...amps,
  ].map((item) => [item.unique_name, item]));
  const recipeByResult = new Map();
  for (const [recipeKey, recipe] of Object.entries(ERecipe ?? {})) {
    if (!recipe?.resultType || recipeByResult.has(recipe.resultType)) continue;
    recipeByResult.set(recipe.resultType, { key: recipeKey, recipe });
  }
  const ownedBlueprintCounts = new Map();
  for (const entry of raw.Recipes ?? []) {
    if (entry?.ItemType) ownedBlueprintCounts.set(entry.ItemType, (ownedBlueprintCounts.get(entry.ItemType) ?? 0) + (entry.ItemCount ?? 1));
  }
  const ownedCraftedCounts = new Map();
  for (const entry of raw.MiscItems ?? []) {
    if (entry?.ItemType) ownedCraftedCounts.set(entry.ItemType, (ownedCraftedCounts.get(entry.ItemType) ?? 0) + (entry.ItemCount ?? 1));
  }
  const pendingCraftedCounts = new Map();
  for (const entry of raw.PendingRecipes ?? []) {
    const pendingRecipe = ERecipe?.[entry?.ItemType] ?? ERecipe?.[entry?.ItemType?.replace('/StoreItems/', '/')];
    const resultType = pendingRecipe?.resultType;
    if (resultType) pendingCraftedCounts.set(resultType, (pendingCraftedCounts.get(resultType) ?? 0) + 1);
  }
  const seenPartUniqueNames = new Set();
  for (const parent of equipmentByUniqueName.values()) {
    const parentRecipe = recipeByResult.get(parent.unique_name);
    if (!parentRecipe || /Prime$/i.test(parent.name || '') || /Prime/i.test(parent.unique_name || '')) continue;
    const parentName = parent.name;
    const childParts = [];
    for (const ingredient of parentRecipe.recipe.ingredients ?? []) {
      const child = recipeByResult.get(ingredient.ItemType);
      // A recipe that consumes another WHOLE weapon/frame/companion (e.g. Akbolto needs
      // Bolto) must not turn that item into a "part": it is already its own inventory item.
      const isWholeEquipment = !/\/Types\/Recipes\//i.test(ingredient.ItemType || '') &&
        (equipmentByUniqueName.has(ingredient.ItemType) || equipmentByUniqueName.has(child?.recipe.resultType)) &&
        !/Component/.test(child?.recipe.resultType || '');
      const childLooksLikePart = /(Component|Barrel|Receiver|Stock|Blade|Handle|Link|Chassis|Helmet|Systems|Wings|Harness|Neuroptics|Cerebrum|Carapace)($|[^a-z])/i.test(child?.recipe.resultType || '');
      if (!child || isWholeEquipment || !childLooksLikePart || primePartUniqueNames.has(child.recipe.resultType) || /Prime/i.test(child.recipe.resultType || '')) continue;
      childParts.push({ resultType: child.recipe.resultType, blueprintKey: child.key });
    }
    const entries = [{ resultType: parent.unique_name, blueprintKey: parentRecipe.key }, ...childParts];
    for (const { resultType, blueprintKey } of entries) {
      // Kubrow/Kavat breed recipes are the companion's construction record,
      // not a separate inventory part. The breed itself already lives in the
      // beasts bucket and must not be surfaced a second time as a part.
      if (resultType === parent.unique_name && parent.category === 'beasts') continue;
      const uniqueName = resultType === parent.unique_name ? blueprintKey : resultType;
      if (seenPartUniqueNames.has(uniqueName) || primePartUniqueNames.has(uniqueName)) continue;
      const blueprintQuantity = ownedBlueprintCounts.get(blueprintKey) ?? 0;
      const craftedQuantity = ownedCraftedCounts.get(resultType) ?? 0;
      const itemName = resultType === parent.unique_name
        ? (resolveName(blueprintKey, dict, locale, ERecipe, EW, EWf, ES, ER) || `${parentName}${BLUEPRINT_SUFFIX[locale] ?? ' Blueprint'}`)
        : resolveName(resultType, dict, locale, EW, EWf, ES, ER, ERecipe);
      const image = resolveImage(resultType, EW, EWf, ES, ER, ERecipe);
      // Keep a verified recipe part even when the current export lacks an
      // icon. The completeness audit must be able to report that gap; silently
      // dropping the item would recreate the missing-parts failure mode.
      if (!itemName) continue;
      seenPartUniqueNames.add(uniqueName);
      parts.push({
        unique_name: uniqueName,
        name: itemName,
        image,
        category: 'parts',
        parent_unique_name: parent.unique_name,
        parent_name: parentName,
        parent_category: parent.category,
        // Drops are keyed by the blueprint, so the acquisition drawer must look that up.
        real_unique_name: blueprintKey,
        blueprint_unique_name: blueprintKey,
        blueprint_quantity: blueprintQuantity,
        quantity: resultType === parent.unique_name ? blueprintQuantity : craftedQuantity,
        crafted_quantity: craftedQuantity,
        // A component blueprint remains in Recipes while its component is in
        // PendingRecipes, but the component is not built until that job is
        // collected. Keep the blueprint quantity for the BP badge while
        // leaving the component itself unowned during the build.
        // The parent's own blueprint row is owned only when the blueprint is in
        // Recipes. Modular parts (Amp prisms, Zaw parts) keep the BUILT item in
        // MiscItems, which used to mark a blueprint the player no longer has as owned.
        owned: resultType === parent.unique_name
          ? blueprintQuantity > 0
          : (pendingCraftedCounts.has(resultType) && craftedQuantity === 0
            ? false
            : blueprintQuantity > 0 || craftedQuantity > 0),
        description: '',
        xp: 0,
        rank: 0,
        max_rank: 0,
        mastered: Boolean(parent.mastered),
        ...(Object.hasOwn(parent, 'masterable') ? { masterable: parent.masterable } : {}),
        is_prime: false,
      });
    }
  }

  // Railjack weapons and ship upgrades share their own inventory tab. Salvage
  // includes installed weapons in the saved inventory; use the larger count
  // rather than adding those same weapons twice. Installed-only saves work too.
  const railjack = [];
  const railjackWeaponCounts = (list) => {
    const counts = new Map();
    for (const entry of list ?? []) {
      if (!entry?.ItemType) continue;
      counts.set(entry.ItemType, (counts.get(entry.ItemType) ?? 0) + (entry.ItemCount ?? 1));
    }
    return counts;
  };
  const salvageWeapons = railjackWeaponCounts(raw.CrewShipRawSalvage);
  const installedWeapons = railjackWeaponCounts(raw.CrewShipWeapons);
  const railjackWeaponCatalog = toMap(exports.ExportWeapons, 'ExportWeapons');
  for (const [uniqueName, entry] of Object.entries(railjackWeaponCatalog)) {
    if (entry.productCategory !== 'CrewShipWeapons') continue;
    const exportName = entry.name;
    const name = isLotusPath(exportName) ? dict[exportName] : exportName;
    if (!name || isLotusPath(name)) continue;
    const quantity = Math.max(salvageWeapons.get(uniqueName) ?? 0, installedWeapons.get(uniqueName) ?? 0);
    railjack.push({
      unique_name: uniqueName, name,
      image: resolveImage(uniqueName, railjackWeaponCatalog),
      category: 'railjack', railjack_type: 'weapons',
      quantity, owned: quantity > 0,
      description: entry.description || '',
      xp: 0, rank: 0, max_rank: 0,
      mastered: false, masterable: false, no_mastery: true,
      mastery_xp: 0, max_mastery_xp: 0,
    });
  }
  // Ship upgrades are named in DE's ExportCustoms. Keep their existing name,
  // image and ownership rules; never derive a display name from an item path.
  const railjackPartCounts = new Map();
  for (const list of [raw.CrewShipRawSalvage, raw.CrewShipWeaponSkins]) {
    for (const entry of list ?? []) {
      const uniqueName = entry?.ItemType;
      if (!uniqueName?.startsWith('/Lotus/Upgrades/Skins/RailJack/')) continue;
      railjackPartCounts.set(uniqueName, (railjackPartCounts.get(uniqueName) ?? 0) + (entry.ItemCount ?? 1));
    }
  }
  for (const [uniqueName, entry] of Object.entries(ECustOrig)) {
    if (!uniqueName.startsWith('/Lotus/Upgrades/Skins/RailJack/')) continue;
    const exportName = entry?.name ?? entry?.displayName;
    const localizedExportName = isLotusPath(exportName) ? dict[exportName] : exportName;
    if (!localizedExportName || isLotusPath(localizedExportName)) continue;
    const name = resolveName(uniqueName, dict, locale, ECustOrig);
    if (!name || isLotusPath(name)) continue;
    const quantity = railjackPartCounts.get(uniqueName) ?? 0;
    railjack.push({
      unique_name: uniqueName,
      name,
      image: resolveImage(uniqueName, ECustOrig),
      category: 'railjack',
      railjack_type: 'ship_upgrades',
      real_unique_name: uniqueName,
      blueprint_quantity: 0,
      crafted_quantity: quantity,
      quantity,
      owned: quantity > 0,
      description: '',
      xp: 0,
      rank: 0,
      max_rank: 0,
      mastered: false,
      masterable: false,
      no_mastery: true,
      mastery_xp: 0,
      max_mastery_xp: 0,
      is_prime: false,
      railjack_part: true,
    });
  }

  // Resource Extractors are a four-item DE catalog whose finished instances
  // live in raw.Drones rather than one of the equipment arrays above. Keep
  // blueprint/crafted quantities separate, matching the existing Prime Set
  // and non-Prime part ownership convention: a blueprint is visible and
  // searchable, but only a finished drone makes the extractor owned.
  const extractorDefinitions = [
    ['/Lotus/Types/Ship/BasicResourceDrone', 'Titan Extractor'],
    ['/Lotus/Types/Ship/AdvancedResourceDrone', 'Titan Extractor Prime'],
    ['/Lotus/Types/Ship/BasicUcResourceDrone', 'Distilling Extractor'],
    ['/Lotus/Types/Ship/AdvancedUcResourceDrone', 'Distilling Extractor Prime'],
  ];
  const extractorDroneCounts = new Map();
  for (const entry of raw.Drones ?? []) {
    if (!EXTRACTOR_IMAGE_PATHS[entry?.ItemType]) continue;
    const quantity = entry.ItemCount ?? 1;
    extractorDroneCounts.set(entry.ItemType, (extractorDroneCounts.get(entry.ItemType) ?? 0) + quantity);
  }
  const extractorBlueprintCounts = new Map();
  for (const entry of raw.Recipes ?? []) {
    const recipe = ERecipe[canonicalUniqueName(entry?.ItemType)] ?? ERecipe[entry?.ItemType];
    if (!recipe?.resultType || !EXTRACTOR_IMAGE_PATHS[recipe.resultType]) continue;
    extractorBlueprintCounts.set(recipe.resultType, (extractorBlueprintCounts.get(recipe.resultType) ?? 0) + (entry.ItemCount ?? 1));
  }
  const extractors = extractorDefinitions.map(([uniqueName, name]) => {
    const official = EDrones[uniqueName];
    name = official?.name ? resolveName(uniqueName, dict, locale, EDrones) : name;
    const craftedQuantity = extractorDroneCounts.get(uniqueName) ?? 0;
    const blueprintQuantity = extractorBlueprintCounts.get(uniqueName) ?? 0;
    const image = resolveImage(uniqueName, { [uniqueName]: { icon: EXTRACTOR_IMAGE_PATHS[uniqueName] } });
    const blueprintUniqueName = Object.entries(ERecipe).find(([, recipe]) => recipe?.resultType === uniqueName)?.[0] ?? `${uniqueName}Blueprint`;
    const item = {
      unique_name: uniqueName,
      name,
      image,
      category: 'parts',
      real_unique_name: uniqueName,
      blueprint_unique_name: blueprintUniqueName,
      blueprint_quantity: blueprintQuantity,
      crafted_quantity: craftedQuantity,
      quantity: craftedQuantity,
      owned: craftedQuantity > 0,
      blueprintOwned: blueprintQuantity > 0,
      description: official?.description ? (dict[official.description] || official.description) : '',
      xp: 0,
      rank: 0,
      max_rank: 0,
      mastered: false,
      is_prime: /Prime$/i.test(name),
    };
    parts.push(item);
    return item;
  });

  // Add non-prime resources
  for (const item of (raw.MiscItems ?? [])) {
    const un = item.ItemType ?? '';
    // Ayatan Stars (OroFusexOrnament*) get a dedicated dashboard widget
    // (inventoryData.amberStarCount/cyanStarCount in Inventory.jsx) but must
    // still be indexed here too - they're also real relic rewards, and
    // skipping them here left relic-ownership matching (getPartObtainedStatus)
    // unable to ever find them, showing owned stars as permanently missing.
    if (un.includes('/Projections/') || un.includes('/Upgrades/Relic/')) continue;
    // Hidden resource — user requested it be excluded (Tethra Data Fragments)
    if (un === '/Lotus/Types/Items/SyndicateDogTags/MuseumDogTag') continue;
    if (PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(un)) continue;
    // Deimos Conservation "Wounded Animal" reward trophies (Common/Uncommon/
    // Rare, Predasite and Vulpaphyla/"Critter" alike) share their exact DE
    // localization string with the real companion breed of the same name
    // (e.g. this item's name loc-tag resolves to "Vizier Predasite", identical
    // to the actual ownable Predasite). Adding one here under that shared name
    // as an owned "resource" made nameToItem's owned-preference collision
    // logic (see its own comment, same bug class as the Grimoire fix) resolve
    // every other name-keyed lookup for the real companion - including the
    // Foundry gilding recipe's ownedCount - as "owned", even when zero of
    // that companion are actually owned (GitHub issue #109, Vizier Predasite
    // falsely OWNED). Already excluded from the separate modular-parts
    // catalog loop below for the same reason; excluded here too since this
    // loop is where the wrongly-named resource entry actually gets created.
    if (un.includes('/WoundedInfested')) continue;
    // Somachord track unlocks (e.g. Crash Course, Core Containment) are music
    // collectibles, not crafting resources — some even share their display
    // name with an unrelated real mod (Crash Course is also an Eidolon Teralyst
    // rifle mod drop). The classic scan-based tracks (/MusicFragments/) are
    // tracked via LoreFragmentScans/codex in Collectibles.jsx, but these newer
    // /SongItems/ tracks (Caliber Chicks, Onlyne, etc.) are granted as owned
    // MiscItems instead and have no ExportCodex entry at all — route them to
    // their own list so Collectibles.jsx can still surface them, instead of
    // silently dropping them.
    const name = resolveName(un, dict, locale, ER, ERel, EW, ES);
    if (un.startsWith('/Lotus/Types/Items/SongItems/')) {
      const songEntry = ER[un];
      const songDescLoctag = songEntry?.description ?? '';
      const songRawDesc = songDescLoctag ? (dict[songDescLoctag] || dict['/' + songDescLoctag] || '') : '';
      songItems.push({
        unique_name: un,
        name,
        description: songRawDesc ? songRawDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim() : '',
        image: resolveImage(un, ER),
        category: 'songItems',
        quantity: item.ItemCount ?? 1,
        owned: true
      });
      continue;
    }
    if (isExcludedInventoryResourceEntry(ER[un], un)) continue;
    // Prime parts are shown in the prime-sets tab, not as resources. Match the
    // ItemType path (always English) — localized names like "Afuris Prime: Lauf"
    // don't contain the English component words.
    const isPrimePart = PRIME_PART_PATH_RE.test(un.split('/').pop());
    if (!isPrimePart) {
      const entry = ER[un];
      const resDescLoctag = entry?.description ?? '';
      const resRawDesc = resDescLoctag ? (dict[resDescLoctag] || dict['/' + resDescLoctag] || '') : '';
      const resDescription = resRawDesc ? resRawDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim() : '';
      // Raw Amp/Zaw/Kitgun crafting pieces (grips, chassis, barrels, handles,
      // tips, clips, balance parts) live in MiscItems alongside real resources
      // but are weapon-building components, not resources - the `amps` array
      // above only tracks assembled/mastery-bearing amps, not spare unbuilt
      // parts, so these have no other home. Same story for non-Head MOA/Hound
      // parts (legs, engine, chassis) - only Head parts get their own
      // mastery-tracked array below; Head paths never appear in raw MiscItems
      // (they're tracked via XPInfo instead), so excluding them here is a
      // safety check against ever double-listing a head, not a live case.
      // Route all of these to their own category instead of mislabeling them,
      // matching the same real ownership data (and picking up their real
      // per-part image via the same ER/ERel/EW/ES lookup used for resources).
      const isPetComponent = (un.includes('/MoaPetParts/') || un.includes('/ZanukaPetParts/')) && !un.includes('Head');
      const isModularComponent = un.includes('/OperatorAmplifiers/') || un.includes('/ModularMelee') || un.includes('ModularSecondary') || isPetComponent || KITGUN_GRIP_LOADER_PART_TYPES.has(EW[un]?.partType) || KDRIVE_PART_TYPES.has(EW[un]?.partType);
      // These are raw crafting components (Hound/MOA/Amp/Zaw parts, etc.) with
      // no mastery state of their own - `masterable: false` (not left
      // undefined) so they're correctly excluded from both the Mastered and
      // Unmastered filters, matching the pattern createItem already uses for
      // other no-mastery parts (see its own masterable comment).
      const obj = { unique_name: un, name, description: resDescription, image: resolveImage(un, ER, ERel, EW, ES), category: isModularComponent ? 'components' : 'resources', resource_family: resourceFamilyForParent(entry?.parentName), parent_name: entry?.parentName ?? '', quantity: item.ItemCount ?? 1, owned: true, masterable: false };
      (isModularComponent ? components : resources).push(obj);
    }
  }

  // Full catalog (owned + unowned) for modular companion-crafting parts DE
  // tags with a real `partType` field in ExportWeapons.json - MOA parts,
  // Hound (Zanuka) parts, Vulpaphyla (Catbrow) and Predasite (internally
  // named "Kubrow" here, a leftover from shared breeding-mechanic code)
  // Antigens/Mutagens. Verified against the user's own real in-game Foundry
  // screenshots (2026-09-08) - "Adlet Core"/"Cela Bracket" (Hound),
  // "Virox Antigen"/"Tethron Antigen" (Predasite) all confirmed present
  // under exactly these partTypes. The raw-inventory scan above only ever
  // surfaces items the player currently owns (and never correctly routed
  // Catbrow/Kubrow-Antigen items to `components` at all, even when owned -
  // left as-is here to avoid an unrelated change); every other Foundry
  // category shows the full browsable catalog including unowned items, so
  // this does the same. Amp/Zaw/Kitgun/K-Drive parts already have their own
  // dedicated full-catalog arrays elsewhere (`amps`, the Kitgun/Zaw
  // reclassification above, `raw.Hoverboards`) and are deliberately excluded
  // here to avoid duplicating them.
  const MODULAR_COMPANION_PART_TYPES = new Set([
    'LWPT_MOA_ENGINE', 'LWPT_MOA_HEAD', 'LWPT_MOA_LEG', 'LWPT_MOA_PAYLOAD',
    'LWPT_ZANUKA_BODY', 'LWPT_ZANUKA_HEAD', 'LWPT_ZANUKA_LEG', 'LWPT_ZANUKA_TAIL',
    'LWPT_CATBROW_ANTIGEN', 'LWPT_CATBROW_MUTAGEN',
    'LWPT_KUBROW_ANTIGEN', 'LWPT_KUBROW_MUTAGEN',
  ]);
  const seenComponentUniqueNames = new Set(components.map((c) => c.unique_name));
  const ownedRawItemTypes = new Set();
  for (const arr of [raw.MiscItems, raw.Resources]) {
    for (const item of (arr ?? [])) {
      if (item?.ItemType) ownedRawItemTypes.add(item.ItemType);
    }
  }
  for (const [un, entry] of Object.entries(EW)) {
    if (!(MODULAR_COMPANION_PART_TYPES.has(entry?.partType) || KITGUN_GRIP_LOADER_PART_TYPES.has(entry?.partType) || AMP_SCAFFOLD_BRACE_PART_TYPES.has(entry?.partType) || KDRIVE_PART_TYPES.has(entry?.partType)) || seenComponentUniqueNames.has(un) || un.includes("/WoundedInfested")) continue;
    const name = dict[entry.name] || entry.name;
    if (!name) continue;
    components.push({
      unique_name: un,
      name,
      description: '',
      image: resolveImage(un, ER, ERel, EW, ES),
      category: 'components',
      quantity: 0,
      owned: ownedRawItemTypes.has(un),
      masterable: false,
    });
  }

  // Predasite/Vulpaphyla Antigens and Mutagens only reach `companions` through
  // the extra item catalog that loads after start-up. File them there from the
  // first load too, so the Foundry Companions tab is complete straight away
  // (they already sit in `components`; this only avoids the temporary gap).
  const COMPANION_PET_PART_TYPES = new Set(['LWPT_CATBROW_ANTIGEN', 'LWPT_CATBROW_MUTAGEN', 'LWPT_KUBROW_ANTIGEN', 'LWPT_KUBROW_MUTAGEN']);
  const companionUnique = new Set(companionsRaw.map((c) => c.unique_name));
  for (const part of components) {
    if (!COMPANION_PET_PART_TYPES.has(EW[part.unique_name]?.partType) || companionUnique.has(part.unique_name)) continue;
    companionsRaw.push(part);
    companionUnique.add(part.unique_name);
  }

  // Full DE resource catalog: parentName is the authoritative family field.
  // The explicit exclusions above remove cosmetics/decorations; all other
  // ExportResources entries are browsable even when quantity is zero.
  // Ayatan Sculptures live in raw.FusionTreasures (split across rows by Sockets),
  // not raw.MiscItems; sum ItemCount per ItemType so the catalog loop reflects owned counts.
  const fusionTreasureCounts = new Map();
  for (const ft of (raw.FusionTreasures ?? [])) {
    const un = ft?.ItemType ?? '';
    if (!un) continue;
    fusionTreasureCounts.set(un, (fusionTreasureCounts.get(un) ?? 0) + (ft.ItemCount ?? 1));
  }
  const ownedResourceUns = new Set([...resources, ...components].map((r) => r.unique_name));
  for (const [un, entry] of Object.entries(ER)) {
    if (isExcludedInventoryResourceEntry(entry, un)) continue;
    if (PRIME_PART_PATH_RE.test(un.split('/').pop())) continue;
    if (un.includes('/WoundedInfested')) continue;
    const isPetComponent = (un.includes('/MoaPetParts/') || un.includes('/ZanukaPetParts/')) && !un.includes('Head');
    const isModularComponent = un.includes('/OperatorAmplifiers/') || un.includes('/ModularMelee') || un.includes('ModularSecondary') || isPetComponent || KITGUN_GRIP_LOADER_PART_TYPES.has(EW[un]?.partType) || KDRIVE_PART_TYPES.has(EW[un]?.partType);
    if (isModularComponent) continue;
    if (ownedResourceUns.has(un)) continue;
    const name = resolveName(un, dict, locale, ER, ERel, EW, ES);
    const resDescLoctag = entry?.description ?? '';
    const resRawDesc = resDescLoctag ? (dict[resDescLoctag] || dict['/' + resDescLoctag] || '') : '';
    const resDescription = resRawDesc ? resRawDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim() : '';
    const ftQty = fusionTreasureCounts.get(un) ?? 0;
    resources.push({ unique_name: un, name, description: resDescription, image: resolveImage(un, ER, ERel, EW, ES), category: 'resources', resource_family: resourceFamilyForParent(entry?.parentName), parent_name: entry?.parentName ?? '', quantity: ftQty, owned: ftQty > 0 });
  }

  // Official catalogs not represented by the mirror. Preserve every identity,
  // including distinct Endo rewards with the same amount.
  const extractorKeys = new Set(extractorDefinitions.map(([key]) => key));
  for (const [table, category] of [[EDrones, 'consumables'], [EFusion, 'resources'], [EOther, 'resources']]) {
    for (const [uniqueName, entry] of Object.entries(table)) {
      if (extractorKeys.has(uniqueName)) continue;
      const description = dict[entry.description] || entry.description || '';
      const fusionName = `${/Railjack/i.test(description) ? 'Railjack Endo' : 'Endo'} ${entry.fusionPoints}`;
      const name = entry.name ? resolveName(uniqueName, dict, locale, table) : table === EFusion ? fusionName : '';
      if (!name) continue;
      const target = category === 'consumables' ? consumables_catalog : resources;
      const existing = target.find(item => canonicalInventoryUniqueName(item.unique_name) === canonicalInventoryUniqueName(uniqueName));
      if (existing) {
        Object.assign(existing, { name, description });
        continue;
      }
      const quantity = (category === 'consumables' ? [...(raw.Drones ?? []), ...(raw.Consumables ?? [])] : raw.MiscItems ?? [])
        .filter(item => canonicalInventoryUniqueName(item.ItemType) === canonicalInventoryUniqueName(uniqueName))
        .reduce((sum, item) => sum + (item.ItemCount ?? 1), 0);
      const item = { unique_name: uniqueName, name, description, image: resolveImage(uniqueName, table), category,
        quantity, owned: quantity > 0, ...(category === 'resources' ? { resource_family: 'other' } : {}) };
      target.push(item);
      if (category === 'consumables' && !consumables.some(item => item.unique_name === uniqueName)) consumables.push(item);
    }
  }

  const resolveRelicRewards = (entry, dict, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, ERew) => {
    if (!entry) return [];
    const mapReward = (r) => {
      const un = r.type || r.rewardItem;
      const norm = un ? un.replace('/StoreItems/', '/') : un;
      const recipe = ERecipe[norm] || ERecipe[un];
      const itemData = ER[norm] || ER[un] || EW[norm] || EW[un] || EWf[norm] || EWf[un];

      return {
        uniqueName: un,
        name: resolveName(un, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys),
        rarity: r.rarity,
        tier: r.rarity === 'COMMON' ? 0 : (r.rarity === 'UNCOMMON' ? 1 : 2),
        ducats: recipe?.primeSellingPrice || itemData?.primeSellingPrice || 0,
        // Same convention as getAllRelicRewards/getRelicRewards in relicParser.js.
        // Relic pools also carry non-Prime loot (Kuva, Riven Fragments, Exilus
        // Adapter blueprints, cosmetic Fusion Treasures) that must not count
        // toward a "missing Prime parts" metric.
        isPrimePart: norm ? norm.includes('Prime') : false,
      };
    };

    return relicRewardPool(entry, ERew).map(mapReward);
  };

  // ── Relics ──────────────────────────────────────────────────────────────────
  const relicGroups = {};
  const relicInventoryItems = Object.values(raw).flatMap((value) => Array.isArray(value) ? value : [])
    .filter((item) => /\/Projections\/|\/Upgrades\/Relic\/|T5VoidProjection/i.test(item.ItemType || ''));
  relicInventoryItems.forEach(item => {
    const un = item.ItemType;
    if (!un) return;
    const normalizedUn = un.replace('/StoreItems/', '/');
    const entry = ERel[un] || ERel[normalizedUn];

    const normalizedRelic = entry ? normalizeRelicEntry(entry, un) : null;

    // Determine refinement level
    const qualityMap = { 'VPQ_BRONZE': 'Intact', 'VPQ_SILVER': 'Exceptional', 'VPQ_GOLD': 'Flawless', 'VPQ_PLATINUM': 'Radiant' };
    const leafQualityMap = { 'Silver': 'Exceptional', 'Gold': 'Flawless', 'Platinum': 'Radiant' };
    let refinement = 'Intact';
    if (entry?.quality && qualityMap[entry.quality]) refinement = qualityMap[entry.quality];
    else {
      const leaf = un.split('/').at(-1) ?? un;
      for (const [rawQ, cleanQ] of Object.entries(leafQualityMap)) {
        if (leaf.endsWith(rawQ)) { refinement = cleanQ; break; }
      }
    }

    // Get base name (stripping quality suffix)
    const fullName = relicNameFromPath(un, ERel);
    const era = fullName.split(' ')[0] ?? 'Other';
    const baseName = (fullName || 'Unknown Relic').replace(/\s\((Intact|Exceptional|Flawless|Radiant)\)$/, '').trim();
    const relicId = baseName;

    if (!relicGroups[relicId]) {
      const relDescLoctag = entry?.description ?? '';
      const relRawDesc = relDescLoctag ? (dict[relDescLoctag] || dict['/' + relDescLoctag] || '') : '';
      const relDescription = relRawDesc ? relRawDesc.replace(/\|[^|]+\|/g, '').replace(/<[^>]*>/g, '').trim() : '';
      relicGroups[relicId] = {
        unique_name: relicId,
        // Multiple refinement qualities of the same relic get merged into one
        // row here (unique_name above is a synthetic display key like "Meso
        // N17", not a real DE path), but acquisition lookups need a genuine
        // path to resolve vaulted status and drop sources - real_unique_name
        // carries that through. Prefer the Intact/Bronze variant since that's
        // the canonical form other acquisition data is keyed against.
        real_unique_name: un,
        name: baseName,
        // Raw DE `category` field (e.g. "A10"), not the display-string-derived
        // `name` above - used by Relics.jsx to merge with getRelicCatalog's
        // entries by real structured identity instead of re-parsing "Lith A10
        // Relic" back apart with regex, which was the root cause of relics
        // silently vanishing under ownership filters on any name-format
        // mismatch (GitHub issue #109, Fix Group B).
        code: normalizedRelic?.category || null,
        era,
        description: relDescription,
        image: resolveImage(un, ERel, normalizedRelic?.icon ? { [un]: { icon: normalizedRelic.icon } } : null),
        category: 'relics',
        refinements: { Intact: 0, Exceptional: 0, Flawless: 0, Radiant: 0 },
        rewards: resolveRelicRewards(entry, dict, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, ERew),
        owned: true
      };
    } else {
      if (refinement === 'Intact') relicGroups[relicId].real_unique_name = un;
      if (relicGroups[relicId].rewards.length === 0) {
        // A previous refinement variant already created the group but had no entry;
        // try to fill in the rewards now that we have one.
        const rewards = resolveRelicRewards(entry, dict, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, ERew);
        if (rewards.length > 0) relicGroups[relicId].rewards = rewards;
      }
    }

    if (relicGroups[relicId].refinements[refinement] !== undefined) {
      relicGroups[relicId].refinements[refinement] += (item.ItemCount ?? 1);
    }
  });
  const relics = Object.values(relicGroups);

  const rivens = [
    ...(raw.RawUpgrades ?? []).filter(u => u.ItemType?.includes('Randomized') || u.ItemType?.includes('RandomMod')).map(u => ({
      unique_name: u.ItemType, image: resolveImage(u.ItemType, EM), category: 'rivens', weapon_type: rivenWeaponType(u.ItemType),
      name: `Veiled ${splitPascal(rivenWeaponType(u.ItemType)).replace(/^\w/, c => c.toUpperCase())} Riven`, veiled: true, owned: true, quantity: u.ItemCount ?? 1
    })),
    ...(raw.Upgrades ?? []).filter(u => u.ItemType?.includes('Randomized')).map(u => {
      const fp = parseFP(u.UpgradeFingerprint);
      const weaponUn = fp.compat ?? fp.challenge?.compat ?? '';
      const weaponName = weaponUn ? resolveName(weaponUn, dict, locale, EW) : 'Unknown';
      const isChallenge = !!fp.challenge;

      let challengeText = '';
      if (isChallenge) {
        const type = fp.challenge.Type || '';
        const baseKey = type.split('/').pop();
        const locKey = `/Lotus/Language/Challenges/Challenge_${baseKey}_Description`;
        const singleLocKey = `/Lotus/Language/Challenges/Challenge_${baseKey}_Single_Description`;

        let rawText = dict[locKey] || dict[singleLocKey] || baseKey;
        challengeText = rawText.replace(/\|COUNT\|/g, fp.challenge.Required || '1');

        if (fp.challenge.Complication) {
          const compBase = fp.challenge.Complication.split('/').pop();
          const compLocKey = `/Lotus/Language/Challenges/Challenge_Complication_${compBase}`;
          const compText = dict[compLocKey] || compBase;
          challengeText += ` ${compText}`;
        }

        challengeText = challengeText.replace(/<[^>]*>/g, '').trim();
      }


      // ── Riven stat values ── (TASK-128)
      //
      // The numbers the game prints on a saved Riven come from the official
      // wiki max-rank range tables plus the saved roll:
      //   roll = Value / 0x3FFFFFFF (0-1 fraction of the stat's range)
      //   value at full rank = min + roll x (max - min)   (buffs AND curses:
      //   do not flip the roll for curses)
      //   value at rank r  = that x (r + 1) / 9
      // That maths lives in ONE place - rivenStatText/rivenStatValue in
      // rivenStatGrade.js - shared with the OCR pop-up. See TASK-128.

      const rivenTypeName = u.ItemType.split('/').pop(); // e.g. LotusRifleRandomModRare
      const rivenTagList = rivenTagInfo[rivenTypeName] ?? {};
      const weaponType = weaponTypeFromRivenType(rivenTypeName);
      const lvl = parseInt(fp.lvl ?? u.UpgradeLevel ?? 0, 10);
      const nBuffs = (fp.buffs ?? []).length;
      const nCurses = (fp.curses ?? []).length;

      const formatStat = (s, pos) => {
        // English statKey first — the price model matches on English keys only.
        // Display label resolves from the game dict (DE's own strings) via the
        // export's stat locTag; falls back to the per-locale i18n rivenStats
        // table, then the English key.
        const tag = s.Tag.split('/').pop();
        const statKey = RIVEN_STAT_MAP[s.Tag] || RIVEN_STAT_MAP[tag]
          || splitPascal(tag.replace(/^(Weapon|Avatar|Innate|Player|Mod)/g, '').replace(/Mod$/g, '').replace(/Damage$/, ' Damage').replace(/Faction/, 'Faction ').replace(/Melee/, '').trim()) || tag;
        let tagName = '';
        const statLoc = rivenTagList[tag]?.locTag;
        if (statLoc) {
          tagName = cleanStatLabel(dict[statLoc] || dict[statLoc.replace(/^\//, '')]);
        }
        if (!tagName) tagName = i18nData?.rivenStats?.[statKey] || statKey;

        const roll = s.Value / 0x3FFFFFFF;
        // The number exactly as the game prints it (sign, %, x-multiplier, s).
        // Null when the stat has no wiki range row: shown as no number rather
        // than a guess.
        const value = rivenStatText(weaponType, statKey, pos, nBuffs, nCurses, roll, lvl);
        if (value == null) {
          logDebug(`riven stat ${tag} (${statKey}) has no wiki range row for ${rivenTypeName} layout ${nBuffs}-${nCurses}; showing no number`);
        }

        // 0-100% roll quality: how close this stat's raw Value landed to the
        // maximum possible roll (buffs) or minimum possible roll (curses,
        // where a "better" curse is a smaller magnitude). Used for stat-based
        // riven grading (perfectness threshold for "God Roll").
        const perfectness = Math.round((pos ? roll : 1 - roll) * 1000) / 10;

        return {
          tag: tagName,
          value: value ?? '',
          positive: pos,
          rawTag: s.Tag,
          statKey,
          isPercent: isPercentRivenStat(statKey),
          perfectness
        };
      };

      const stats = [...(fp.buffs ?? []).map(b => formatStat(b, true)), ...(fp.curses ?? []).map(b => formatStat(b, false))];

      let rivenFullName = `${weaponName} Riven`;
      if (!isChallenge && (fp.buffs ?? []).length > 0) {
        const getTagEntry = (tag) => rivenTagList[tag];
        const sortedBuffs = [...(fp.buffs ?? [])].sort((a, b) => {
          if (a.Value === b.Value) {
            return (getTagEntry(a.Tag)?.value ?? 0) - (getTagEntry(b.Tag)?.value ?? 0);
          }
          return b.Value - a.Value;
        });
        let name = '';
        for (const buff of sortedBuffs) {
          const entry = getTagEntry(buff.Tag);
          if (!entry) continue;
          if (buff.Tag === sortedBuffs[sortedBuffs.length - 1].Tag) {
            name += entry.suffix ?? '';
          } else if (buff.Tag === sortedBuffs[0].Tag) {
            name += (entry.prefix ?? '').charAt(0).toUpperCase() + (entry.prefix ?? '').slice(1);
          } else {
            name += '-' + (entry.prefix ?? '');
          }
        }
        if (name) rivenFullName = `${weaponName} ${name}`;
      } else if (isChallenge) {
        rivenFullName = `${weaponName} Riven (Challenge)`;
      }

      const rivenEntry = EM[u.ItemType];

      return {
        unique_name: u.ItemType,
        item_id: u.ItemId?.$oid ?? null,
        image: resolveImage(weaponUn, EW),
        category: 'rivens',
        weapon_type: rivenWeaponType(weaponUn || u.ItemType),
        weapon_name: weaponName,
        // English weapon name for the price model (localized names like
        // "Скиайати" never match the model's English keys).
        weapon_name_en: exports.WI_Weapons?.[weaponUn]?.name || nameFromPath(weaponUn) || weaponName,
        name: rivenFullName,
        veiled: false,
        rank: parseInt(fp.lvl || u.UpgradeLevel || 0, 10),
        rerolls: fp.rerolls ?? u.RerollCount ?? 0,
        polarity: fp.pol ?? rivenEntry?.polarity ?? null,
        stats,
        perfectness: stats.length ? Math.round(stats.reduce((sum, s) => sum + s.perfectness, 0) / stats.length * 10) / 10 : 0,
        challenge: challengeText,
        owned: true,
        mr: fp.lvlReq ?? EW[weaponUn]?.masteryReq ?? 0
      };
    })
  ];

  // DE gives every player-facing record a name. A record whose DE name is
  // empty is an internal base type or default, and any name shown for it
  // would be made up from its path, so it is removed from every bucket.
  const namelessDeTables = ['ExportResources', 'ExportCustoms', 'ExportFlavour', 'ExportUpgrades', 'ExportGear', 'ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportKeys'];
  const hasEmptyDeName = (uniqueName) => {
    const key = canonicalInventoryUniqueName(uniqueName || '');
    return namelessDeTables.some((table) => {
      const entry = exports?.[table]?.[key] || exports?.[table]?.[uniqueName];
      return entry && Object.hasOwn(entry, 'name') && !String(entry.name ?? '').trim();
    });
  };
  for (const bucket of [warframes, primary, secondary, melee, kitguns, zaws, sentinels, moas, hounds, beasts,
    archwings, kdrives, archweapons, necramechs, amps, arcanes, consumables, rivens, parts, prime_parts, components, resources,
    mods_catalog, arcanes_catalog, consumables_catalog, appearance_catalog, landing_craft_catalog]) {
    if (!Array.isArray(bucket)) continue;
    for (let i = bucket.length - 1; i >= 0; i -= 1) {
      const un = bucket[i]?.unique_name;
      // Also the documented list of items the user decided are not items
      // (placeholder-exceptions.json), whichever category they were filed in.
      if (hasEmptyDeName(un) || PLACEHOLDER_EXCEPTION_UNIQUE_NAMES.has(canonicalInventoryUniqueName(un || ''))) bucket.splice(i, 1);
    }
  }

  const dedupeSummary = reconcileInventoryBuckets({
    warframes, primary, secondary, melee, kitguns, zaws, sentinels, moas, hounds, beasts,
    archwings, kdrives, archweapons, necramechs, amps, arcanes, consumables, rivens,
    parts, prime_parts, components, resources,
  });
  // (Logged from the UI thread in Inventory.jsx: a dynamic import of the logger here breaks the worker bundle.)

  // ── Modular mastery components ──────────────────────────────────────────────
  // ── Owned-item lookup maps for modular components ────────────────────────────
  // Kitgun: barrel path → highest-XP build's custom name
  const kitgunBarrelToCustomName = {};
  [...(raw.Pistols ?? []), ...(raw.LongGuns ?? [])].forEach(item => {
    const barrel = item.ModularParts?.[0];
    if (!barrel || (!barrel.toLowerCase().includes('barrel'))) return;
    const existing = kitgunBarrelToCustomName[barrel];
    const xp = item.XP ?? 0;
    if (!existing || xp > existing.xp) {
      kitgunBarrelToCustomName[barrel] = { xp, name: item.ItemName || item.CustomName || '' };
    }
  });

  // Zaw: tip path → highest-XP build's custom name
  const zawTipToCustomName = {};
  (raw.Melee ?? []).forEach(item => {
    const parts = item.ModularParts ?? [];
    const tip = parts.find(p => p.includes('/Tip') || p.includes('/Tips'));
    if (!tip) return;
    const existing = zawTipToCustomName[tip];
    const xp = item.XP ?? 0;
    if (!existing || xp > existing.xp) {
      zawTipToCustomName[tip] = { xp, name: item.ItemName || item.CustomName || '' };
    }
  });

  // MOA: head path → highest-XP pet's custom name
  const moaHeadToCustomName = {};
  (raw.MoaPets ?? []).forEach(item => {
    const head = (item.ModularParts ?? []).find(p => p.includes('MoaPetHead'));
    if (!head) return;
    const existing = moaHeadToCustomName[head];
    const xp = item.XP ?? 0;
    if (!existing || xp > existing.xp) {
      moaHeadToCustomName[head] = { xp, name: item.ItemName || item.CustomName || item.Details?.Name || '' };
    }
  });

  // Hound: head path → highest-XP pet's custom name (pets in KubrowPets with Zanuka type)
  const houndHeadToCustomName = {};
  (raw.KubrowPets ?? []).filter(p => p.ItemType?.includes('Zanuka')).forEach(item => {
    const head = (item.ModularParts ?? []).find(p => p.includes('ZanukaPetPartHead'));
    if (!head) return;
    const existing = houndHeadToCustomName[head];
    const xp = item.XP ?? 0;
    if (!existing || xp > existing.xp) {
      houndHeadToCustomName[head] = { xp, name: item.ItemName || item.CustomName || item.Details?.Name || '' };
    }
  });

  // Kitgun: mastery is per chamber (barrel part), not per full build.
  // KITGUN_BARREL_PREFIXES/isKitgunPart defined earlier, shared with the
  // weaponsRaw classification above.
  const kitgunChambers = Object.entries(EW)
    .filter(([un]) => isKitgunPart(un) && un.endsWith('Part'))
    .map(([un]) => {
      const xp = xpMap[un] ?? 0;
      // Kitguns are weapons (100 mastery per rank)
      const rank = calculateRank(xp, 'weapons', un);
      const mastery_xp = rank * 100;
      const ownedCustomName = kitgunBarrelToCustomName[un]?.name || '';
      const baseName = resolveName(un, dict, locale, EW);
      return {
        unique_name: un,
        name: ownedCustomName ? `${baseName} (${ownedCustomName})` : baseName,
        image: resolveImage(un, EW), category: 'kitguns',
        xp, rank, mastery_xp, owned: xp > 0, mastered: mastery_xp >= 3000,
        ownedCustomName,
      };
    });

  // Zaw: mastery is per strike (Tip part)
  const seenZawNames = new Set();
  const zawStrikes = Object.entries(EW)
    .filter(([un]) => un.includes('/Ostron/Melee/') && un.includes('/Tip') && !un.includes('PvP'))
    .map(([un]) => {
      const baseName = resolveName(un, dict, locale, EW);
      if (seenZawNames.has(baseName)) return null;
      seenZawNames.add(baseName);
      const xp = xpMap[un] ?? 0;
      // Zaws are weapons (100 mastery per rank)
      const rank = calculateRank(xp, 'weapons', un);
      const mastery_xp = rank * 100;
      const ownedCustomName = zawTipToCustomName[un]?.name || '';
      return {
        unique_name: un,
        name: ownedCustomName ? `${baseName} (${ownedCustomName})` : baseName,
        image: resolveImage(un, EW), category: 'zaws',
        xp, rank, mastery_xp, owned: xp > 0, mastered: mastery_xp >= 3000,
        ownedCustomName,
      };
    })
    .filter(Boolean);

  // MOA: mastery is per head model
  const moaHeads = Object.entries(EW)
    .filter(([un]) => un.includes('/MoaPetParts/MoaPetHead'))
    .map(([un]) => {
      const xp = xpMap[un] ?? 0;
      // MOAs are heavy (200 mastery per rank)
      const rank = calculateRank(xp, 'moas', un);
      const mastery_xp = rank * 200;
      const ownedCustomName = moaHeadToCustomName[un]?.name || '';
      // The per-part display image (e.g. Oloro Moa's actual head art) lives in
      // the wfcd "Pets" data merged into the Sentinels/Companions table (ES),
      // not the raw Weapons export (EW) - EW alone can 404 on a real path
      // where ES actually has the asset.
      const baseName = resolveName(un, dict, locale, EW, ES);
      return {
        unique_name: un,
        name: ownedCustomName ? `${baseName} (${ownedCustomName})` : baseName,
        image: resolveImage(un, EW, ES), category: 'moas',
        xp, rank, mastery_xp, owned: xp > 0, mastered: mastery_xp >= 6000,
        ownedCustomName,
      };
    });

  // Hound: mastery is per head model
  const houndHeads = Object.entries(EW)
    .filter(([un]) => un.includes('/ZanukaPetParts/ZanukaPetPartHead'))
    .map(([un]) => {
      const xp = xpMap[un] ?? 0;
      // Hounds are heavy (200 mastery per rank)
      const rank = calculateRank(xp, 'hounds', un);
      const mastery_xp = rank * 200;
      const ownedCustomName = houndHeadToCustomName[un]?.name || '';
      // Same reasoning as moaHeads above - the real per-part art (e.g. Bhaira/
      // Hec Hound) lives in the wfcd "Pets" data merged into ES, not EW alone.
      const baseName = resolveName(un, dict, locale, EW, ES);
      return {
        unique_name: un,
        name: ownedCustomName ? `${baseName} (${ownedCustomName})` : baseName,
        image: resolveImage(un, EW, ES), category: 'hounds',
        xp, rank, mastery_xp, owned: xp > 0, mastered: mastery_xp >= 6000,
        ownedCustomName,
      };
    });

  // Exalted/ability weapons (Excalibur Umbra's Exalted Blade, Sevagoth's
  // Shadow Claws Prime, Chesa's claw weapon, Necramech ability weapons, etc.)
  // live in raw.SpecialItems, which was never read anywhere - these owned
  // weapons (with their own mod configs/polarity/XP) never got surfaced at
  // all. DE's own frame.exalted / sentinel.exalted / sentinel.defaultWeapon
  // fields are the authoritative weapon->parent relationship (the same
  // source acquisitionInfo.js's buildExaltedWeaponIndex uses for acquisition
  // text) - attach each owned one directly onto its parent Warframe/
  // companion card rather than listing it as a separate top-level item.
  const exaltedParentOf = {};
  for (const [parentUn, entry] of Object.entries(EWf)) {
    for (const w of (entry?.exalted || [])) {
      const key = (w || '').replace('/StoreItems/', '/');
      if (key) exaltedParentOf[key] = parentUn;
    }
  }
  for (const [parentUn, entry] of Object.entries(ES)) {
    for (const w of (entry?.exalted || [])) {
      const key = (w || '').replace('/StoreItems/', '/');
      if (key) exaltedParentOf[key] = parentUn;
    }
    if (entry?.defaultWeapon) {
      exaltedParentOf[entry.defaultWeapon.replace('/StoreItems/', '/')] = parentUn;
    }
  }
  const exaltedWeaponsByParent = {};
  for (const item of (raw.SpecialItems ?? [])) {
    const un = item.ItemType;
    if (!un) continue;
    const parentUn = exaltedParentOf[un.replace('/StoreItems/', '/')];
    if (!parentUn) continue;
    const name = resolveName(un, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys);
    const image = resolveImage(un, EW, EWf, ES, ER);
    (exaltedWeaponsByParent[parentUn] ??= []).push({ unique_name: un, name, image, xp: item.XP ?? 0, owned: true });
  }
  for (const parentArray of [warframes, sentinels, moas, hounds, beasts, necramechs]) {
    for (const parent of parentArray) {
      const weapons = exaltedWeaponsByParent[parent.unique_name];
      if (weapons) parent.exaltedWeapons = weapons;
    }
  }

  // These internal records can be present in several buckets, so apply the
  // same documented filter once before constructing the full catalog.
  for (const list of [warframes, primary, secondary, melee, kitguns, zaws, sentinels, moas, hounds, beasts, archwings, kdrives, archweapons, necramechs, amps, arcanes, consumables, resources, components, rivens, prime_parts, parts]) {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      if (isInternalCatalogPlaceholder(list[index])) list.splice(index, 1);
    }
  }

  // List behind the Inventory Weapons tab. DE files MOA/Hound parts, Amp parts,
  // Archwings and K-Drive boards under weapon categories; rows already listed in
  // their own tab are left out so they are not shown twice. Computed before
  // `all` because the Exalted weapons and the Grimoire exist only here (they have
  // no primary/secondary/melee slot), and All must list them too.
  const weaponsTab = (() => {
    const shownElsewhere = new Set();
    for (const list of [companionsRaw, moaHeads, houndHeads, amps, archwings, kdrives, components, resources]) {
      for (const item of list || []) if (item?.unique_name) shownElsewhere.add(item.unique_name);
    }
    return weaponsRaw.filter((item) => !shownElsewhere.has(item.unique_name) && !item.alternate_mode);
  })();

  const catalogItems = [...warframes, ...primary, ...secondary, ...melee, ...kitguns, ...zaws, ...sentinels, ...moas, ...hounds, ...beasts, ...archwings, ...kdrives, ...archweapons, ...necramechs, ...amps, ...arcanes, ...consumables, ...resources, ...components, ...rivens, ...prime_parts, ...parts, ...railjack, ...weaponsTab];

  // Backfill images DE does ship but our export records don't point at: DE's
  // StoreIcons files for weapons/archwings are named after the item's English
  // display name without spaces (SteflosPrime.png, Amesha.png), which differs
  // from the uniqueName leaf that resolveImage already tries. Exact filename
  // match inside StoreIcons only; never touches an item that already has one.
  if (activeLeafImageMap) {
    for (const item of catalogItems) {
      if (item.image || !item.name) continue;
      const match = activeLeafImageMap.get(`${String(item.name).replace(/[^A-Za-z0-9]/g, '')}.png`);
      if (match?.hash && match.path.includes('/StoreIcons/')) {
        item.image = `asset-cache://content.warframe.com/PublicExport${match.path}!${match.hash}`;
      }
    }
  }

  const all = [];
  const allSeen = new Set();
  for (const item of catalogItems) {
    const key = canonicalInventoryUniqueName(item.unique_name || '');
    if (!key || allSeen.has(key)) continue;
    allSeen.add(key);
    all.push(item);
  }

  const playerLevel = raw.PlayerLevel ?? 0;
  const rivenBin = raw.RandomModBin ?? { Slots: 0, Extra: 0 };

  const miscItems = raw.MiscItems ?? [];
  const voidTraces = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/VoidTearDrop')?.ItemCount ?? 0;
  const voidTracesMax = (playerLevel * 50) + 100;
  // Currency paths verified against the bundled DE export. Vitus Essence
  // is named Elitium internally. Regal Aya still has no verified currency
  // record in this bundle; do not invent a path or balance for it.
  const ducats = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/PrimeBucks')?.ItemCount ?? 0;
  const aya = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/SchismKey')?.ItemCount ?? 0;
  const steelEssence = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/SteelEssence')?.ItemCount ?? 0;
  const vitusEssence = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/Elitium')?.ItemCount ?? 0;
  const rivenSlivers = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/RivenFragment')?.ItemCount ?? 0;
  // Resolved directly here (not looked up from the `resources` array) since
  // that array only contains an entry when the player owns at least one -
  // these header counters need a real icon even at 0 (e.g. a fresh account
  // with 0 Ducats/Aya).
  const ayaImage = resolveImage('/Lotus/Types/Items/MiscItems/SchismKey', ER, ERel, EW, ES);
  const steelEssenceImage = resolveImage('/Lotus/Types/Items/MiscItems/SteelEssence', ER, ERel, EW, ES);
  const vitusEssenceImage = resolveImage('/Lotus/Types/Items/MiscItems/Elitium', ER, ERel, EW, ES);
  const vitusEssenceName = resolveName('/Lotus/Types/Items/MiscItems/Elitium', dict, locale, ER);
  const rivenSliversImage = resolveImage('/Lotus/Types/Items/MiscItems/RivenFragment', ER, ERel, EW, ES);

  const formaCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/Forma')?.ItemCount ?? 0;
  const auraFormaCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/FormaAura')?.ItemCount ?? 0;
  const stanceFormaCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/FormaStance')?.ItemCount ?? 0;
  const umbraFormaCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/FormaUmbra')?.ItemCount ?? 0;
  const reactorCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/OrokinReactor')?.ItemCount ?? 0;
  const catalystCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/MiscItems/OrokinCatalyst')?.ItemCount ?? 0;

  const cyanStarCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentA')?.ItemCount ?? 0;
  const amberStarCount = miscItems.find(i => i.ItemType === '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB')?.ItemCount ?? 0;

  // Nightwave standing - find the current season affiliation
  let nightwaveStanding = 0
  let nightwaveTitle = 0
  const affiliations = raw.Affiliations ?? []
  for (const aff of affiliations) {
    if (aff.Tag && aff.Tag.includes('Intermission')) {
      nightwaveStanding = aff.Standing ?? 0
      nightwaveTitle = aff.Title ?? 0
      // Standing over 10000 should flip the level
      while (nightwaveStanding >= 10000) {
        nightwaveStanding -= 10000;
        nightwaveTitle += 1;
      }
      break
    }
  }

  // ── Reverse ingredient index ──
  // Maps each item's unique_name to the list of recipes that consume it as an
  // ingredient.  Used to surface a "Crafting Ingredient" badge in Inventory.jsx.
  // Shares the same filter logic as the craftable computation above.
  const neededForCrafting = {};
  Object.entries(ERecipe ?? {}).forEach(([bpKey, recipe]) => {
    if (!recipe || !recipe.resultType) return;
    // Skip Helminth abilities, quest items, and component BPs (same as craftable)
    if (bpKey.includes('AbilityOverride')) return;
    if (recipe.resultType?.includes('/Abilities/')) return;
    if (bpKey.includes('Quest')) return;
    if (bpKey.includes('HelmetBlueprint') || bpKey.includes('ChassisBlueprint') || bpKey.includes('SystemsBlueprint') || bpKey.includes('HarnessBlueprint') || bpKey.includes('WingsBlueprint')) return;
    const resultName = resolveName(recipe.resultType, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys);
    (recipe.ingredients ?? []).forEach(ing => {
      if (!ing.ItemType) return;
      if (!neededForCrafting[ing.ItemType]) neededForCrafting[ing.ItemType] = [];
      neededForCrafting[ing.ItemType].push({
        name: resultName,
        count: ing.ItemCount ?? 1,
      });
    });
  });
  // Annotate items in the `all` array that are needed as ingredients
  all.forEach(item => {
    const details = neededForCrafting[item.unique_name];
    if (details) {
      item.needed_for_crafting = true;
      item.crafting_details = details;
    }
  });

  const wishlist = (raw.Wishlist ?? []).map(w => {
    if (typeof w === 'string') {
      const name = resolveName(w, dict, locale, EW, EWf, ES, ER, ECust, EGear, EM, EA, EB) || nameFromPath(w);
      return { unique_name: w, name };
    }
    return null;
  }).filter(Boolean);

  // Recipes outside the equipment catalog (the old `craftable_extra` /
  // "More Recipes" tab) are now split into normal, clickable catalog buckets:
  // foundry_misc_catalog stays on the Foundry under the new "Miscellaneous"
  // tab (still grouped by the old group headings), the other four folds are
  // merged into the existing Appearance/Gear/Landing Craft/Primary tabs, and
  // recipes that are not built in the Foundry at all (hidden recipes, DE's
  // FormaOmega test blueprint, Railjack Dry Dock hull repairs, vendor Pax
  // arcanes) are dropped. Each catalog entry carries `foundryGroup`.
  const foundryMiscCatalog = [];
  const foundryAppearanceCatalog = [];
  const foundryGearCatalog = [];
  const foundryLandingCraftCatalog = [];
  const foundryPrimaryCatalog = [];
  const foundryWarframeCatalog = [];
  const foundrySecondaryCatalog = [];
  const foundryMeleeCatalog = [];
  const foundryModularCatalog = [];
  const foundryArchCatalog = [];

  const webAddressImageItems = all.filter((item) => /^https?:\/\//i.test(item.image || ''));
  const unresolvedImageItems = all.filter((item) => !item.image || isLotusPath(item.image) || webAddressImageItems.includes(item));
  const hasTauriBridge = typeof globalThis.__TAURI_INTERNALS__?.invoke === 'function'
    || typeof globalThis.window?.__TAURI_INTERNALS__?.invoke === 'function';
  if (hasTauriBridge) {
    logDebug('state.parse.image_audit', {
      count: unresolvedImageItems.length,
      names: unresolvedImageItems.slice(0, 10).map((item) => item.name),
      web_address_count: webAddressImageItems.length,
      web_address_names: webAddressImageItems.slice(0, 10).map((item) => item.name),
    }, { screen: 'inventory', phase: 'complete' });
  }

  return {
    account: {
      mastery_rank: playerLevel,
      credits: raw.RegularCredits ?? 0,
      platinum: raw.PremiumCredits ?? 0,
      riven_capacity: 15 + playerLevel + (rivenBin.Extra ?? 0),
      void_traces: voidTraces,
      void_traces_max: voidTracesMax,
      ducats,
      aya,
      aya_image: ayaImage,
      steel_essence: steelEssence,
      steel_essence_image: steelEssenceImage,
      vitus_essence: vitusEssence,
      vitus_essence_image: vitusEssenceImage,
      vitus_essence_name: vitusEssenceName,
      riven_slivers: rivenSlivers,
      riven_slivers_image: rivenSliversImage,
      forma: formaCount,
      aura_forma: auraFormaCount,
      stance_forma: stanceFormaCount,
      umbra_forma: umbraFormaCount,
      orokin_reactor: reactorCount,
      orokin_catalyst: catalystCount,
      nightwave_standing: nightwaveStanding,
      nightwave_title: nightwaveTitle,
      endo: raw.FusionPoints ?? 0,
    },
    wishlist,
    Affiliations: raw.Affiliations ?? [],
    SupportedSyndicate: raw.SupportedSyndicate ?? null,
    DailyFocus: raw.DailyFocus ?? 0,
    FocusXP: raw.FocusXP ?? {},
    warframes,
    // Compatibility list behind the Inventory Weapons tab (see `weaponsTab`).
    weapons: weaponsTab,
    railjack,
    primary, secondary, melee, kitguns, zaws,
    companions: companionsRaw, // Compatibility
    sentinels, moas, hounds, beasts, robotics,
    companion_weapons,
    vehicles: [...archwings, ...kdrives], // Compatibility
    archwings, kdrives,
    archweapons, necramechs, amps, mods, mods_catalog, peely_pix, arcanes, arcanes_catalog, landing_craft, landing_craft_catalog, relics, resources, components, parts, extractors, consumables, consumables_catalog, appearance_catalog, rivens, prime_parts, primeSets, dedupeSummary, intrinsics, starchart, plexus, all,
    kitgunChambers, zawStrikes, moaHeads, houndHeads,

    // ── Comprehensive owned-item-path set ──
    // Scans every top-level array in the raw inventory for {ItemType: ...}
    // entries, regardless of which field it's under. This exists so that
    // "do I own this DE item path" checks (Baro's offer list, future
    // collectibles/cosmetics tracking, etc.) don't depend on us having
    // explicitly parsed that specific category (Suits, Mods, FlavourItems,
    // WeaponSkins, ...) into its own named field first - anything DE returns
    // with an ItemType, known or not yet wired up, ends up in this set.
    // Does NOT replace the category-specific parsed arrays above (all,
    // mods, etc.) which carry richer per-item data (rank, name, image) -
    // this is purely for "owned: yes/no" lookups by raw unique_name.
    allOwnedItemTypes: (() => {
      const set = new Set();
      for (const value of Object.values(raw)) {
        if (!Array.isArray(value)) continue;
        for (const entry of value) {
          if (entry && typeof entry === 'object' && typeof entry.ItemType === 'string') {
            set.add(entry.ItemType);
          }
        }
      }
      return Array.from(set);
    })(),

    // ── Ayatan / Endo ──
    fusionTreasures: raw.FusionTreasures ?? [],
    amberStarCount,
    cyanStarCount,

    // ── Collectibles ──
    collectibleSeries: raw.CollectibleSeries ?? [],
    loreFragmentScans: raw.LoreFragmentScans ?? [],
    songItems,
    discoveredMarkers: raw.DiscoveredMarkers ?? [],
    customMarkers: raw.CustomMarkers ?? [],
    NemesisHistory: raw.NemesisHistory ?? [],
    periodicMissionCompletions: raw.PeriodicMissionCompletions ?? [],
    // ── Craftable Items (all recipes with ingredient checks) ──
    craftable: (() => {
      const craftableItems = [];
      const foundryResultSeen = new Set();

      // DE's recipe export carries no category field, so a recipe outside
      // the equipment catalog is grouped by its result item's own
      // `productCategory` in the DE export tables, with a resource-family
      // fallback for MiscItems-style results.
      const productCategoryFor = (resultType) => {
        for (const table of [EW, EWf, ES, ER, EA, EM, ECust, EGear]) {
          const entry = table?.[resultType];
          if (entry?.productCategory) return entry.productCategory;
        }
        return null;
      };
      const foundryGroupFor = (bpKey, resultType, isComponentBlueprint) => {
        if (bpKey.includes('AbilityOverride') || resultType?.includes('/Abilities/')) return 'helminth';
        if (bpKey.includes('Quest')) return 'quest';
        if (isComponentBlueprint) return 'component_blueprints';
        const category = productCategoryFor(resultType);
        if (category === 'WeaponSkins') return 'skins';
        if (category === 'ShipDecorations') return 'ship_decorations';
        const entry = [ER, EM, ECust, EGear].map((table) => table?.[resultType]).find(Boolean);
        return resourceFamilyForParent(entry?.parentName);
      };

      // Inventory payloads and export recipe keys may differ only by the
      // StoreItems namespace. Counts used for readiness must use one identity
      // for both forms, otherwise a blueprint can appear absent (or a recipe
      // can be treated as ready without checking the real blueprint record).
      const canonicalInventoryType = (value) => value?.replace('/StoreItems/', '/') ?? value;

      // Build ingredient inventory map for quick lookup
      const resourceCounts = {};
      const miscComponentCounts = {};

      // Count resources from the raw inventory. Current exporter payloads put
      // ordinary resources (including Orokin Cells) in MiscItems, while older
      // payloads used Resources. Treat both as resource inventories, but keep
      // them out of ownedItemCounts below so the processed `all` list cannot
      // add a second synthetic copy.
      for (const arr of [raw.Resources, raw.MiscItems]) {
        for (const resource of (arr ?? [])) {
          if (!resource?.ItemType) continue;
          const key = canonicalInventoryType(resource.ItemType);
          resourceCounts[key] = (resourceCounts[key] ?? 0) + (resource.ItemCount ?? 1);
          if (arr === raw.MiscItems && key.includes('Component')) {
            miscComponentCounts[key] = (miscComponentCounts[key] ?? 0) + (resource.ItemCount ?? 1);
          }
        }
      }

      // PendingRecipes contains blueprints, while recipe ingredients use the
      // finished component result type. Resolve that relationship once so an
      // in-progress component can be shown without treating it as built.
      const pendingBuildCounts = {};
      for (const pending of raw.PendingRecipes ?? []) {
        const pendingRecipe = ERecipe?.[pending?.ItemType] ?? ERecipe?.[canonicalInventoryType(pending?.ItemType)];
        const resultType = pendingRecipe?.resultType;
        if (!resultType) continue;
        const key = canonicalInventoryType(resultType);
        pendingBuildCounts[key] = (pendingBuildCounts[key] ?? 0) + 1;
      }
      const pendingBuildCount = Object.values(pendingBuildCounts).reduce((sum, count) => sum + count, 0);
      let recipesWithBuiltComponents = 0;

      // Get player's owned blueprints from inventory (with counts)
      // Note: raw.Recipes is included in inventoryArrays below, so we use ownedItemCounts

      // Build map of all owned items (for checking components, etc.)
      const ownedItemCounts = {};
      const inventoryArrays = [
        raw.Suits, raw.LongGuns, raw.Pistols, raw.Melee,
        raw.Sentinels, raw.KubrowPets, raw.MoaPets, raw.SentinelWeapons,
        raw.SpaceMelee, raw.SpaceGuns, raw.MechSuits, raw.OperatorAmps,
        raw.SpaceSuits, raw.Hoverboards, raw.Drones, raw.Recipes, raw.Consumables
      ];

      for (const arr of inventoryArrays) {
        if (arr) {
          for (const item of arr) {
            const un = item.ItemType;
            if (un) {
              const key = canonicalInventoryType(un);
              ownedItemCounts[key] = (ownedItemCounts[key] ?? 0) + (item.ItemCount ?? 1);
            }
          }
        }
      }

      // Also check the processed all array, for owned items whose category
      // (e.g. modular companions) isn't backed by any raw array above. Items
      // already counted from a raw array must not be added again here, or an
      // item present in both (e.g. a Pistol) gets double-counted. This must
      // also check resourceCounts, not just ownedItemCounts: a crafted-but-
      // unassembled Prime weapon part (e.g. AfurisPrimeBarrel) is tracked as
      // a MiscItem and already counted into resourceCounts above, but its
      // ingredient ItemType doesn't contain "Component" so recipe ingredient
      // resolution sums resourceCounts + ownedItemCounts for it - without
      // this check it was recounted a second time here, inflating "have" to
      // 2x the real owned quantity for every such part.
      all.forEach(item => {
        if (item.owned && item.unique_name && item.category !== 'resources') {
          const key = canonicalInventoryType(item.unique_name);
          if (!(key in ownedItemCounts) && !(key in resourceCounts)) ownedItemCounts[key] = item.unique_name.endsWith('Component') ? (item.quantity ?? 0) : 1;
        }
      });

      // Mastered items set
      const masteredSet = new Set(
        all.filter(i => i.mastered).map(i => i.name)
      );

      // name → item index for O(1) lookups inside the recipe loop.
      // Two unrelated real DE items can share a display name (e.g. the real
      // "Grimoire" Tome secondary vs. an unowned "TnDoppelgangerGrimoire"
      // variant also named "Grimoire") - naively letting whichever is
      // iterated last in `all` win previously caused a real, mastered
      // weapon's own name-keyed lookups (recipe/mastery) to resolve to the
      // wrong, never-owned duplicate instead. Same collision class already
      // solved in warframeItemsTransform.js's nameToImage build (see
      // `nameConflicts`) - here, prefer an owned/mastered entry over an
      // unowned duplicate rather than dropping the key outright, since
      // downstream consumers expect every real item name to resolve to
      // something.
      const nameToItem = new Map();
      for (const item of all) {
        const existing = nameToItem.get(item.name);
        if (!existing || ((item.owned || item.mastered) && !(existing.owned || existing.mastered))) {
          nameToItem.set(item.name, item);
        }
      }
      const equipmentCategories = new Set([
        'warframes', 'primary', 'secondary', 'melee', 'sentinels', 'moas',
        'hounds', 'beasts', 'robotics', 'companions', 'companion_weapons',
        'archwings', 'archweapons', 'necramechs', 'kdrives', 'amps',
      ]);

      // Quest items that must stay on Miscellaneous even if they appear in a
      // Warframe/weapon recipe chain or have consumable/quest categories.
      const QUEST_MISC_RECIPE_PATHS = new Set([
        '/Lotus/Types/Keys/PatientZeroKeyBlueprint',
        '/Lotus/Types/Recipes/Components/BrandRemovalBlueprint',
        '/Lotus/Types/Recipes/Components/InfestedIrradiatedBaitBallBlueprint',
        '/Lotus/Types/Recipes/Components/UmbraEchoesBlueprint',
        '/Lotus/Types/Recipes/Components/VorBoltRemoverBlueprint',
        '/Lotus/Types/Recipes/HunhowTrinketBlueprint',
        '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconABlueprint',
        '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconBBlueprint',
        '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconCBlueprint',
        '/Lotus/Types/Gameplay/EntratiLab/Quest/GargoyleRecipeItem',
        '/Lotus/Types/Keys/BardQuest/BardQuestSequencerBlueprint',
        '/Lotus/Types/Keys/FairyQuestKeyBlueprint',
        '/Lotus/Types/Keys/GolemQuestKeyBlueprint',
        '/Lotus/Types/Keys/InfestedAladVQuest/InfestedAladKeyBlueprint',
        '/Lotus/Types/Keys/LimboQuest/LimboChassisKeyBlueprint',
        '/Lotus/Types/Keys/LimboQuest/LimboHelmetKeyBlueprint',
        '/Lotus/Types/Keys/LimboQuest/LimboSystemsKeyBlueprint',
        '/Lotus/Types/Keys/LimboQuestKeyBlueprint',
        '/Lotus/Types/Keys/MirageQuestKeyBlueprint',
        '/Lotus/Types/Keys/MummyQuestKeyBlueprint',
      ]);

      const ARCHON_MELEE_BLUEPRINTS = new Set([
        '/Lotus/Types/Recipes/Weapons/NewWar/ArchonDualDaggersBlueprint',
        '/Lotus/Types/Recipes/Weapons/NewWar/ArchonTridentBlueprint',
        '/Lotus/Types/Recipes/Weapons/NewWar/ArchonWhipBlueprint',
      ]);

      // Build ingredient -> consumer recipes index ONCE before the recipe loop
      // so part blueprints can be placed by following the game's recipe chain.
      const recipesByIngredient = new Map();
      for (const [rKey, rVal] of Object.entries(ERecipe ?? {})) {
        if (!rVal?.resultType || rVal.hidden === true) continue;
        for (const ing of (rVal.ingredients ?? [])) {
          if (!ing?.ItemType) continue;
          const ingKey = canonicalInventoryType(ing.ItemType);
          let list = recipesByIngredient.get(ingKey);
          if (!list) {
            list = [];
            recipesByIngredient.set(ingKey, list);
          }
          list.push({ bpKey: rKey, recipe: rVal });
        }
      }

      const finishedItemTabFor = (resultType) => {
        const wf = EWf?.[resultType];
        if (wf) {
          if (wf.productCategory === 'Suits') return 'warframe';
          if (wf.productCategory === 'SpaceSuits' || wf.productCategory === 'MechSuits') return 'arch';
        }
        const wep = EW?.[resultType];
        if (wep) {
          if (wep.productCategory === 'LongGuns') return 'primary';
          if (wep.productCategory === 'Pistols') return 'secondary';
          if (wep.productCategory === 'Melee') return 'melee';
          if (wep.productCategory === 'SpaceGuns' || wep.productCategory === 'SpaceMelee') return 'arch';
        }
        return null;
      };

      const isPartRecipeResult = (resultType) => {
        if (!resultType) return false;
        return resultType.startsWith('/Lotus/Types/Recipes/WarframeRecipes/')
          || resultType.startsWith('/Lotus/Types/Recipes/ArchwingRecipes/')
          || resultType.startsWith('/Lotus/Types/Recipes/Weapons/WeaponParts/')
          || resultType.startsWith('/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/Mechs/');
      };

      const resolvePartTabByChain = (startResultType) => {
        const visited = new Set([canonicalInventoryType(startResultType)]);
        let frontier = [canonicalInventoryType(startResultType)];
        for (let depth = 0; depth < 3 && frontier.length > 0; depth += 1) {
          const nextFrontier = [];
          for (const itemKey of frontier) {
            const consumers = recipesByIngredient.get(itemKey);
            if (!consumers) continue;
            for (const { recipe: nextRecipe } of consumers) {
              const nextResult = nextRecipe?.resultType;
              if (!nextResult) continue;
              const tab = finishedItemTabFor(nextResult);
              if (tab) return tab;
              const nextKey = canonicalInventoryType(nextResult);
              if (!visited.has(nextKey)) {
                visited.add(nextKey);
                nextFrontier.push(nextKey);
              }
            }
          }
          frontier = nextFrontier;
        }
        return null;
      };

      // Process each recipe
      Object.entries(ERecipe ?? {}).forEach(([bpKey, recipe]) => {
        if (!recipe || !recipe.resultType) return;

        const resultName = resolveName(recipe.resultType, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys);

        // Helminth abilities, quest items, and component blueprints (Helmet/
        // Chassis/Systems/Harness/Wings - shown as components in the main BP)
        // stay out of the main catalog and go to `craftable_extra` instead,
        // rather than being dropped entirely.
        const isComponentBlueprint = bpKey.includes('HelmetBlueprint') || bpKey.includes('ChassisBlueprint') || bpKey.includes('SystemsBlueprint') || bpKey.includes('HarnessBlueprint') || bpKey.includes('WingsBlueprint');
        let isExtra = bpKey.includes('AbilityOverride') || recipe.resultType?.includes('/Abilities/') || bpKey.includes('Quest') || isComponentBlueprint;

        // Check if this is a main BP that could have components (warframes, archwings, etc)
        const isMainItemBP = (bpKey.includes('/Recipes/WarframeRecipes/') || bpKey.includes('/Recipes/ArchwingRecipes/')) && !bpKey.includes('Component');
        const isOwned = (ownedItemCounts[canonicalInventoryType(bpKey)] ?? 0) > 0;

        // The Foundry catalog needs every equipment recipe so an unowned item
        // can still show its component circles and missing quantities. Keep
        // non-equipment recipes out of the catalog, while retaining the
        // existing owned/component-based behavior for other recipe consumers.
        const catalogItem = nameToItem.get(resultName.replace(BLUEPRINT_SUFFIX[locale] ?? ' Blueprint', ''))
          ?? nameToItem.get(resultName.replace(BLUEPRINT_SUFFIX[locale] ?? ' Blueprint', '') + ' Prime');
        // Some modular companion parts (for example Aegron Gyro) have an
        // export identity that does not resolve through the display-name
        // index. Use the authoritative export tables as a second signal so
        // their recipes are not dropped before the Foundry can display them.
        const isExportedEquipment = [EW, EWf, ES].some((table) =>
          table && Object.prototype.hasOwnProperty.call(table, recipe.resultType)
        );
        // A resource result (e.g. Purified Heciphron) has no equipment bucket:
        // the Foundry only iterates the buckets in ALL_KEYS, and a resource
        // item lives in `resources`, which carries no recipe row. Owning the
        // blueprint must not skip the catalog placement for such a result, or
        // the recipe is lost to the screen entirely (TASK-159).
        const resultHasEquipmentBucket = equipmentCategories.has(catalogItem?.category) || isExportedEquipment;
        let showBP = isOwned || resultHasEquipmentBucket;

        // If it's a main BP and player doesn't own it, also show it when they
        // own any component BPs for it - but only to ADD to showBP, never to
        // narrow it back: showBP may already be true from the broadened
        // equipment check above (isExportedEquipment/equipmentCategories),
        // which must always win for unowned main items like an un-crafted
        // Warframe with zero components owned yet.
        if (isMainItemBP && !isOwned && !showBP) {
          const base = bpKey.replace('/Lotus/Types/Recipes/WarframeRecipes/', '').replace('/Lotus/Types/Recipes/ArchwingRecipes/', '').replace('Blueprint', '');
          const prefix = bpKey.includes('ArchwingRecipes') ? '/Lotus/Types/Recipes/ArchwingRecipes/' : '/Lotus/Types/Recipes/WarframeRecipes/';
          const componentBPs = [
            `${prefix}${base}HelmetBlueprint`,
            `${prefix}${base}ChassisBlueprint`,
            `${prefix}${base}SystemsBlueprint`,
            `${prefix}${base}HarnessBlueprint`,
            `${prefix}${base}WingsBlueprint`
          ];
          showBP = componentBPs.some(cb => (ownedItemCounts[canonicalInventoryType(cb)] ?? 0) > 0);
        }

        if (!showBP) isExtra = true;
        if (isOwned && !resultHasEquipmentBucket) isExtra = true;
        if (recipe.hidden === true || recipe.resultType?.includes('/Vehicles/Hoverboard/HoverboardParts/PartComponents/') || ARCHON_MELEE_BLUEPRINTS.has(bpKey)) {
          isExtra = true;
        }

        // Get count of this BP owned
        const bpCount = ownedItemCounts[canonicalInventoryType(bpKey)] ?? 0;

        const baseName = resultName.replace(BLUEPRINT_SUFFIX[locale] ?? ' Blueprint', '').replace(' Prime', ' Prime');

        // Check if player has the full item (owned)
        const ownedItem = nameToItem.get(baseName);
        const ownedCount = ownedItem ? (ownedItem.quantity ?? 1) : 0;
        const fullItemOwned = ownedCount > 0;

        // Check if mastered - O(1) from the name index
        const masteredEntry = (nameToItem.get(baseName) ?? nameToItem.get(baseName + ' Prime'))
          || sentinels?.find(i => i.name === baseName || i.name === baseName + ' Prime')
          || moas?.find(i => i.name === baseName || i.name === baseName + ' Prime')
          || hounds?.find(i => i.name === baseName || i.name === baseName + ' Prime')
          || beasts?.find(i => i.name === baseName || i.name === baseName + ' Prime');

        // XP is keyed by resultType (item path), not blueprint path (bpKey)
        const xp = xpMap[recipe.resultType] ?? 0;
        const isMastered = (masteredEntry?.mastered ?? false) || (xp > 0);
        let hasMastery = masteredEntry ? (masteredEntry.category !== 'resources' && masteredEntry.category !== 'mods' && masteredEntry.category !== 'arcanes' && masteredEntry.category !== 'prime_parts') : (xp > 0);

        // Modular parts mastery fix: only Strikes, Chambers, and Heads provide mastery
        if (hasMastery && (bpKey.includes('Modular') || bpKey.includes('/Ostron/Melee/') || bpKey.includes('/SolarisUnited/') || bpKey.includes('/InfKitGun/'))) {
          const isMasteryPart = bpKey.includes('/Barrel/') || bpKey.includes('/Barrels/') || bpKey.includes('/Tip/') || bpKey.includes('/Tips/') || bpKey.includes('MoaPetHead') || bpKey.includes('ZanukaPetPartHead');
          if (!isMasteryPart) hasMastery = false;
        }

        // Check all ingredients - separate crafted vs blueprints. Inventory
        // quantities must be allocated across repeated recipe entries: Twin
        // Kohmak has two Kohmak ingredients, and one owned Kohmak cannot
        // satisfy both rows independently.
        const ingredientUsage = {};
        const ingredients = (recipe.ingredients ?? []).map(ing => {
          const ingName = resolveName(ing.ItemType, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys);

          let have = 0;
          let bpOwned = 0;
          let bpReady = false;
          let subIngredients = null;

          // For component blueprints (Helmet/Chassis/Systems/etc), separate crafted from BPs
          const isComponent = ing.ItemType.includes('Component');
          if (isComponent) {
            // Crafted component count
            const componentKey = canonicalInventoryType(ing.ItemType);
            have = (resourceCounts[componentKey] ?? 0) + (ownedItemCounts[componentKey] ?? 0);
            // Blueprint count (separate)
            const bpKey = ing.ItemType.replace('Component', 'Blueprint');
            bpOwned = ownedItemCounts[canonicalInventoryType(bpKey)] ?? 0;

            // Check if component blueprint is ready to craft
            const bpRecipe = ERecipe?.[bpKey];
            if (bpRecipe?.ingredients) {
              bpReady = bpRecipe.ingredients.every(subIng => {
                const subKey = canonicalInventoryType(subIng.ItemType);
                const subHave = (resourceCounts[subKey] ?? 0) + (ownedItemCounts[subKey] ?? 0);
                return subHave >= (subIng.ItemCount ?? 1);
              });

              // Get sub-ingredients for tooltip. Uses the same shared
              // `ingredientUsage` allocation tracker as the top-level loop
              // below (GitHub issue #109) - without it, a resource needed by
              // more than one component's own blueprint (e.g. both
              // Neuroptics and Chassis needing Rubedo) would show the full
              // owned count in each tooltip independently, instead of
              // splitting it across both, the same double-counting bug the
              // top-level loop was already fixed for.
              subIngredients = bpRecipe.ingredients.map(subIng => {
                const subKey = canonicalInventoryType(subIng.ItemType);
                const subNeed = subIng.ItemCount ?? 1;
                const subAlreadyAllocated = ingredientUsage[subKey] ?? 0;
                const subHave = Math.max(0, (resourceCounts[subKey] ?? 0) + (ownedItemCounts[subKey] ?? 0) - subAlreadyAllocated);
                ingredientUsage[subKey] = subAlreadyAllocated + subNeed;
                return {
                  name: resolveName(subIng.ItemType, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys),
                  itemType: subIng.ItemType,
                  have: subHave,
                  need: subNeed,
                  image: resolveImage(subIng.ItemType, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe)
                };
              });
            }
          } else {
            // For regular resources/items - count both resources and owned items
            const ingredientKey = canonicalInventoryType(ing.ItemType);
            have = (resourceCounts[ingredientKey] ?? 0) + (ownedItemCounts[ingredientKey] ?? 0);
          }

          const need = ing.ItemCount ?? 1;
          const ingredientKey = canonicalInventoryType(ing.ItemType);
          const alreadyAllocated = ingredientUsage[ingredientKey] ?? 0;
          have = Math.max(0, have - alreadyAllocated);
          ingredientUsage[ingredientKey] = alreadyAllocated + need;
          const image = resolveImage(ing.ItemType, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe);
          const building = pendingBuildCounts[ingredientKey] ?? 0;
          return { name: ingName, have, need, itemType: ing.ItemType, image, bpOwned, isComponent, bpReady, subIngredients, building };
        });

        if (ingredients.some((ingredient) => ingredient.isComponent && (miscComponentCounts[canonicalInventoryType(ingredient.itemType)] ?? 0) > 0)) {
          recipesWithBuiltComponents += 1;
        }

        const allIngredientsMet = ingredients.every(ing => ing.have >= ing.need);
        const readyToCraft = bpCount > 0 && allIngredientsMet;

        // No separate "parts" section needed - ingredients already has everything

        const recipeRow = {
          ...(isExtra ? { foundryGroup: foundryGroupFor(bpKey, recipe.resultType, isComponentBlueprint) } : {}),
          bpName: resultName,
          baseName,
          componentBased: isMainItemBP && !isOwned,
          image: resolveImage(recipe.resultType, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe),
          buildTime: recipe.buildTime ?? (12 * 3600),
          buildPrice: recipe.buildPrice ?? 0,
          ingredients,
          allIngredientsMet,
          readyToCraft,
          bpCount,
          ownedCount,
          fullItemOwned,
          isMastered,
          hasMastery,
          uniqueName: bpKey,
          resultType: recipe.resultType,
          outputQty: recipe.num === undefined ? 1 : recipe.num
        };

        if (!isExtra) {
          craftableItems.push(recipeRow);
        } else {
          // Placement rules for the recipes the equipment catalog excludes
          // (the old "More Recipes" tab, now "Miscellaneous" plus four
          // existing tabs). Recipes not actually built in the Foundry leave
          // the screen entirely: hidden game records, DE's FormaOmega test
          // blueprint (Fixed Facts above show the current counts), Railjack
          // hull parts repaired at the clan Dry Dock, and the vendor-bought
          // Pax kitgun arcanes.
          const extraGroup = recipeRow.foundryGroup;
          const extraParentEntry = [ER, EM, ECust, EGear].map((table) => table?.[recipe.resultType]).find(Boolean);
          const extraParentName = extraParentEntry?.parentName ?? '';
          const extraProductCategory = productCategoryFor(recipe.resultType);
          const leavesFoundry = recipe.hidden === true
            || bpKey.endsWith('/FormaOmegaBlueprint')
            || extraParentName === '/Lotus/Types/Items/ShipFeatureItems/Railjack/RailjackHullFeatureItem'
            || bpKey === '/Lotus/Types/Items/ShipFeatureItems/Railjack/RailjackHullFeatureItemBlueprint'
            || bpKey === '/Lotus/Types/Recipes/SolarisRecipes/Arcanes/BulletToBatteryBlueprint'
            || bpKey === '/Lotus/Types/Recipes/SolarisRecipes/Arcanes/EnergyEfficiencyOnHeadshotBlueprint'
            || bpKey === '/Lotus/Types/Recipes/SolarisRecipes/Arcanes/EyeInTheSkyBlueprint';
          if (!leavesFoundry) {
            // Keep the recipe in `craftable` (so the normal Foundry card and
            // recipe drawer resolve it through `recipeByResult`) and add a
            // catalog row for exactly one Foundry tab. A result with two
            // recipes appears only once: the first recipe wins.
            craftableItems.push(recipeRow);
            if (!foundryResultSeen.has(canonicalInventoryType(recipe.resultType))) {
              foundryResultSeen.add(canonicalInventoryType(recipe.resultType));
              const catalogItem = {
                unique_name: recipe.resultType,
                name: resultName,
                image: recipeRow.image,
                owned: false,
                masterable: false,
                foundryGroup: extraGroup,
              };
              if (QUEST_MISC_RECIPE_PATHS.has(bpKey)) {
                foundryMiscCatalog.push(catalogItem);
              } else if (recipe.resultType?.includes('/Vehicles/Hoverboard/HoverboardParts/PartComponents/')
                || recipe.resultType?.includes('/OperatorAmplifiers/')) {
                foundryModularCatalog.push(catalogItem);
              } else if (ARCHON_MELEE_BLUEPRINTS.has(bpKey)) {
                foundryMeleeCatalog.push(catalogItem);
              } else if (extraGroup === 'skins' || (extraGroup === 'component_blueprints' && extraProductCategory === 'WeaponSkins')) {
                foundryAppearanceCatalog.push(catalogItem);
              } else if (extraGroup === 'consumables'
                || (extraGroup === 'other' && (extraParentName === '/Lotus/Types/Game/Restorative' || extraParentName === '/Lotus/Types/Game/SummonNpcItem'))
                || (extraGroup === 'quest' && extraParentName === '/Lotus/Types/Restoratives/TitaniaQuest/SpecterSummonBase')
                || recipe.resultType === '/Lotus/Types/Items/Eidolon/InfestedEventClanIngredient'
                || recipe.resultType === '/Lotus/Types/Items/Eidolon/InfestedEventIngredient') {
                foundryGearCatalog.push(catalogItem);
              } else if (extraProductCategory === 'Ships' || extraParentName === '/Lotus/Types/Items/MiscItems/ShipComponentItem') {
                foundryLandingCraftCatalog.push(catalogItem);
              } else if (extraProductCategory === 'LongGuns') {
                foundryPrimaryCatalog.push(catalogItem);
              } else {
                const partTab = isPartRecipeResult(recipe.resultType) ? resolvePartTabByChain(recipe.resultType) : null;
                if (partTab === 'warframe') foundryWarframeCatalog.push(catalogItem);
                else if (partTab === 'primary') foundryPrimaryCatalog.push(catalogItem);
                else if (partTab === 'secondary') foundrySecondaryCatalog.push(catalogItem);
                else if (partTab === 'melee') foundryMeleeCatalog.push(catalogItem);
                else if (partTab === 'arch') foundryArchCatalog.push(catalogItem);
                else foundryMiscCatalog.push(catalogItem);
              }
            }
          }
        }
      });

      // The parser also runs in plain Node test processes and in contexts
      // where Tauri's invoke bridge is not installed (notably the data
      // worker's isolated runtime). Avoid creating an unflushable retry
      // queue there; the desktop runtime has the bridge and records this
      // summary through the existing logger.
      const hasTauriBridge = typeof globalThis.__TAURI_INTERNALS__?.invoke === 'function'
        || typeof globalThis.window?.__TAURI_INTERNALS__?.invoke === 'function';
      if (hasTauriBridge) {
        logDebug('state.parse.foundry_counts', {
          recipes: craftableItems.length,
          recipes_with_built_components: recipesWithBuiltComponents,
          in_progress_builds: pendingBuildCount,
        }, { screen: 'foundry', phase: 'complete' });
      }

      return craftableItems;
    })(),
    foundry_misc_catalog: foundryMiscCatalog,
    foundry_appearance_catalog: foundryAppearanceCatalog,
    foundry_gear_catalog: foundryGearCatalog,
    foundry_landing_craft_catalog: foundryLandingCraftCatalog,
    foundry_primary_catalog: foundryPrimaryCatalog,
    foundry_warframe_catalog: foundryWarframeCatalog,
    foundry_secondary_catalog: foundrySecondaryCatalog,
    foundry_melee_catalog: foundryMeleeCatalog,
    foundry_modular_catalog: foundryModularCatalog,
    foundry_arch_catalog: foundryArchCatalog,

    foundry: (raw.PendingRecipes ?? []).map(p => {
      const recipe = ERecipe[p.ItemType];
      const resultType = recipe?.resultType ?? p.ItemType;
      const completionDate = p.CompletionDate?.$date?.$numberLong;
      const finishTime = completionDate ? parseInt(completionDate, 10) / 1000 : 0;

      const name = resolveName(resultType, dict, locale, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe, EKeys);

      // Try to find if this is a subcomponent (Systems, Neuroptics, Chassis, Barrel, etc)
      // and find its "Parent" item.
      let parentName = name;
      if (name.includes(' Systems')) parentName = name.replace(' Systems', '');
      else if (name.includes(' Neuroptics')) parentName = name.replace(' Neuroptics', '');
      else if (name.includes(' Chassis')) parentName = name.replace(' Chassis', '');
      else if (name.includes(' Harness')) parentName = name.replace(' Harness', '');
      else if (name.includes(' Barrel')) parentName = name.replace(' Barrel', '');
      else if (name.includes(' Receiver')) parentName = name.replace(' Receiver', '');
      else if (name.includes(' Stock')) parentName = name.replace(' Stock', '');
      else if (name.includes(' Grip')) parentName = name.replace(' Grip', '');
      else if (name.includes(' String')) parentName = name.replace(' String', '');
      else if (name.includes(' Limb')) parentName = name.replace(' Limb', '');
      else if (name.includes(' Blade')) parentName = name.replace(' Blade', '');
      else if (name.includes(' Hilt')) parentName = name.replace(' Hilt', '');
      else if (name.includes(BLUEPRINT_SUFFIX[locale] ?? ' Blueprint')) parentName = name.replace(BLUEPRINT_SUFFIX[locale] ?? ' Blueprint', '');

      // Find the parent item in 'all' items to check ownership/mastery
      const parentItem = all.find(i => i.name === parentName || i.name === (parentName + (BLUEPRINT_SUFFIX[locale] ?? ' Blueprint')));

      return {
        unique_name: p.ItemType,
        result_type: resultType,
        name,
        parentName,
        parentOwned: parentItem?.owned ?? false,
        parentMastered: parentItem?.mastered ?? false,
        image: resolveImage(resultType, EW, ES, ER, EWf, EA, EM, ECust, EGear, ERecipe),
        finishTime,
        buildTime: recipe?.buildTime ?? (12 * 3600),
        // Preserve the consumed recipe inputs. Relic history needs these when
        // a parent item is already in the Foundry and its component
        // blueprints have consequently disappeared from inventory.
        recipeIngredients: recipe?.ingredients ?? [],
        ready: finishTime > 0 && (Date.now() / 1000) > finishTime,
        ...p
      }
    }),
    globalBoosters: (raw.GlobalUpgrades || []).map(u => {
      const typeMap = {
        'GAMEPLAY_KILL_XP_AMOUNT': 'Affinity Booster',
        'GAMEPLAY_MONEY_PICKUP_AMOUNT': 'Credit Booster',
        'GAMEPLAY_PICKUP_AMOUNT': 'Resource Booster'
      }
      return {
        name: typeMap[u.UpgradeType] || splitPascal(u.UpgradeType.replace('GAMEPLAY_', '')),
        expiry: u.Expiry,
        activation: u.Activation
      }
    })
  };
}

// ─── Relic Name Helper ────────────────────────────────────────────────────────

/**
 * Derive a human-readable relic name from its internal path.
 * Tries the ExportRelics entry first (era + category + quality).
 * Falls back to parsing the leaf segment of the path (e.g. T4VoidProjectionGoldP
 * → "Axi P Relic (Radiant)").
 * Called before parseInventory groups relics by base name.
 */
export function relicNameFromPath(path, ERel = {}) {
  const leaf = path.split('/').at(-1) ?? path;
  const entry = ERel[path] || ERel[path.replace('/StoreItems/', '/')];

  const qualityMap = {
    'Bronze': 'Intact',
    'Silver': 'Exceptional',
    'Gold': 'Flawless',
    'Platinum': 'Radiant'
  };

  const vpqMap = {
    'VPQ_BRONZE': 'Intact',
    'VPQ_SILVER': 'Exceptional',
    'VPQ_GOLD': 'Flawless',
    'VPQ_PLATINUM': 'Radiant'
  };

  if (entry) {
    const normalized = normalizeRelicEntry(entry, path);
    const era = normalized.era || 'Unknown';
    const cat = normalized.category || 'Unknown';
    let quality = 'Intact';

    if (entry.quality && vpqMap[entry.quality]) {
      quality = vpqMap[entry.quality];
    } else {
      for (const [raw, clean] of Object.entries(qualityMap)) {
        if (leaf.endsWith(raw)) { quality = clean; break; }
      }
    }

    return `${era} ${cat} Relic (${quality})`;
  }

  // Fallback if no entry found
  const tierMatch = leaf.match(/^T(\d)VoidProjection/i);
  if (tierMatch) {
    const tiers = { '1': 'Lith', '2': 'Meso', '3': 'Neo', '4': 'Axi', '5': 'Requiem' };
    const era = tiers[tierMatch[1]] || 'Other';
    let rest = leaf.replace(/^T\dVoidProjection/i, '');
    let quality = '';
    for (const [raw, clean] of Object.entries(qualityMap)) {
      if (rest.endsWith(raw)) {
        rest = rest.replace(raw, '');
        quality = clean;
        break;
      }
    }
    let baseName = splitPascal(rest).replace(/Relic$/, '').trim();
    // Requiem relics use T5VoidProjectionImmortalA/B/C/D and the newer
    // T5VoidProjectionImmortalOmniA naming instead of ordinary lettered
    // Void relic categories. Keep them grouped as the game's I-IV/Eterna
    // relics even when the matching export entry is unavailable.
    if (tierMatch[1] === '5') {
      const requiemMatch = rest.match(/^Immortal(OmniA?|A|B|C|D)/i);
      const requiemNames = { A: 'I', B: 'II', C: 'III', D: 'IV', Omni: 'Eterna', OmniA: 'Eterna' };
      if (requiemMatch) baseName = requiemNames[requiemMatch[1]] || baseName;
    }
    return `${era} ${baseName} Relic${quality ? ` (${quality})` : ''}`;
  }

  return splitPascal(leaf.replace(/Relic$/, ' Relic')).trim();
}

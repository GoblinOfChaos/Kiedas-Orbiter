// High-Performance Acquisition Data Module for Kiedas Orbiter (O(1) Indexed)
import { invoke } from './logging/tauri';
import { sortSourcesByChanceInRotations } from './chanceSort';
import { toCurrentSourceSentences } from './acquisitionText.js';
import resourceLocationsData from '../../src-tauri/data/assets/data/resource-locations.json' with { type: 'json' };
import warframeAcquisitionsData from '../../src-tauri/data/assets/data/warframe-acquisitions.json' with { type: 'json' };
import wikiResearchData from '../../src-tauri/data/assets/data/wiki-research-table.json' with { type: 'json' };
import wikiVendorsData from '../../src-tauri/data/assets/data/wiki-vendors-table.json' with { type: 'json' };

let itemIndex = null;
let itemNameIndex = null;
let componentIndex = null;
let wikiAcquisitionIndex = null;
let loadPromise = null;
const canonicalPath = (value) => typeof value === 'string' ? value.replaceAll('/StoreItems/', '/') : value;

export const WARFRAME_ACQUISITIONS = structuredClone(warframeAcquisitionsData);

const FORMA_CURRENT_ROUTES = 'Blueprint drops from certain Relics (1x from Common and 2x from Uncommon). Purchased blueprint from Acrithis\'s shop for 10 Pathos Clamp. Blueprint received as a Daily Tribute. Found very rarely in Rare or Reinforced Storage Containers in Zariman Ten Zero, Void, and Lua. One rare storage container is guaranteed from the Lua Music Puzzle. Sometimes acquired from the 1999 Calendar. Sometimes available for purchase as a three-Forma bundle from Teshin for Steel Essence. Purchased complete from Nakak in Cetus for 3,000 Operational Supply Standing and 5,000 Credits. Purchased complete from the Market for 20 Platinum. Purchased complete from the Market as a three-Forma bundle for 35 Platinum.';
WARFRAME_ACQUISITIONS.forma.general = FORMA_CURRENT_ROUTES;
WARFRAME_ACQUISITIONS.forma.blueprint = FORMA_CURRENT_ROUTES;

function sanitizeRouteTable(table) {
  for (const entry of Object.values(table)) {
    if (typeof entry === 'string') continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    for (const [key, value] of Object.entries(entry)) {
      if (typeof value !== 'string') continue;
      const sentences = toCurrentSourceSentences(value);
      entry[key] = sentences.length ? sentences.join(' ') : null;
    }
  }
}

function sanitizeRouteMap(map) {
  for (const [key, value] of Object.entries(map)) {
    if (typeof value !== 'string') continue;
    const sentences = toCurrentSourceSentences(value);
    map[key] = sentences.length ? sentences.join(' ') : null;
  }
}

sanitizeRouteTable(WARFRAME_ACQUISITIONS);
// RESOURCE_LOCATIONS lives in src-tauri/data/assets/data/resource-locations.json.
// Source notes for entries in that file (moved here from beside the entries):
// 5 gear-wheel Specters with no acquisition info anywhere in the app's
// data layers (RESOURCE_LOCATIONS, wiki fallback JSONs, DropsAll.json) -
// none of these are RNG mission drops, quest-adjacent, or standing
// purchases, so no existing layer could ever have modeled them. Sources
// verified against the wiki's master Specter page (wiki.warframe.com/w/
// Specter, "Miscellaneous Specters" section) 2026-09-14.
// Hex Treasures - the 8 items collected in Höllvania missions and traded
// to Leticia Garcia for Hex standing. Verified against the real wiki
// (2026-09-07): Big Bytes Pizza and Argon Burger Meal are each a
// guaranteed find in every Höllvania mission; the other 6 are a random
// draw among themselves per mission - the wiki doesn't differentiate
// acquisition further between those 6, so the same text is accurate for
// all of them, not a guessed pattern. Also obtainable from the Techrot
// Safe (Hell-Scrub missions, requires a Biocode), Höllvania Bounties, and
// Parazon Mercy on Technocyte Coda enemies.
// DIRECTGIFTZ store items (KIM app / Kinemantik Instant Messenger) - a
// separate mechanic from Hex Treasures above (purchased with Höllars, not
// found in missions/traded to Leticia). Verified directly against the
// real wiki (2026-09-15, wiki.warframe.com/w/Kinemantik_Instant_Messenger),
// not guessed from item names - originally misdiagnosed as Velimir's Mall
// "Furnishings" vendor (a completely different, non-overlapping item list
// also checked against the wiki) before finding the real source. All 49
// Gift items (/Lotus/Types/Gameplay/1999Wf/Gifts/*) covered by this one
// store, cross-checked 1:1 against the wiki's own DIRECTGIFTZ table - no
// leftover/unmatched items either direction.
export const RESOURCE_LOCATIONS = { ...resourceLocationsData };
sanitizeRouteMap(RESOURCE_LOCATIONS);
export const WIKI_RESEARCH = wikiResearchData;
export const WIKI_VENDORS = wikiVendorsData;

export function loadAcquisitionData() {
  if (itemIndex && wikiAcquisitionIndex) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = Promise.all([
    invoke('read_file_bytes', { relative: 'data/assets/data/warframe-items-acquisition.json' })
      .then((bytes) => {
        const arr = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
        itemIndex = new Map(arr.map((item) => [item.uniqueName, item]));
        itemNameIndex = new Map(arr.filter(i => i.name).map((item) => [item.name.toLowerCase(), item]));
        componentIndex = new Map();
        for (const item of arr) {
          for (const component of item.components || []) {
            if (component?.uniqueName && Array.isArray(component.drops) && component.drops.length > 0 && !componentIndex.has(component.uniqueName)) {
              componentIndex.set(component.uniqueName, component);
            }
          }
        }
      })
      .catch(() => {
        itemIndex = new Map();
        itemNameIndex = new Map();
        componentIndex = new Map();
      }),
    invoke('read_file_bytes', { relative: 'data/assets/data/wiki-verified-all-acquisitions.json' })
      .then((bytes) => {
        const data = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
        wikiAcquisitionIndex = new Map(Object.entries(data).map(([k, v]) => [k.toLowerCase().trim(), v]));
      })
      .catch(() => {
        wikiAcquisitionIndex = new Map();
      })
  ]);
  return loadPromise;
}

// warframe-items-acquisition.json represents every acquisition path as a
// `drops` entry with a `chance`, including guaranteed standing/reputation
// vendor purchases (Syndicates, Cetus/Fortuna/Deimos/Duviri hub vendors,
// Conclave, etc.), which get `chance: 1` (100%) since the purchase is
// always available - not because it's a real drop. That's indistinguishable
// from a genuine 100%-guaranteed boss/container reward at the data-shape
// level, so it silently outranks acquisition_overrides.json's real vendor
// text (confirmed live: "Abating Link" showed a "New Loka, Flawless - 100%"
// pseudo-drop-table instead of the actual Standing-cost purchase text).
// This list is the exact, manually-verified set of vendor/Syndicate/hub
// names observed in that file's `location` field for this pattern - it
// intentionally does NOT include boss/enemy/container names (Alad V,
// Jackal, Orokin Storage Container, etc.), which really are guaranteed
// on-kill/on-open rewards and should keep showing as 100%.
const FAKE_DROP_VENDOR_NAMES = new Set([
  'Arbiters of Hexis', 'Cephalon Simaris', 'Cephalon Suda', 'Conclave', 'Entrati',
  "Kahl's Garrison", 'NecraLoid', 'New Loka', 'Operational Supply', 'Ostron',
  'Red Veil', 'Solaris United', 'Steel Meridian', 'The Holdfasts',
  'The Perrin Sequence', 'The Quills', 'Ventkids', 'Vox Solaris',
]);

function isFakeVendorPurchaseDrop(d) {
  if (d?.chance !== 1) return false;
  const vendorName = (d.location || '').split(',')[0].split('(')[0].trim();
  return FAKE_DROP_VENDOR_NAMES.has(vendorName);
}

export function getItemDrops(uniqueName) {
  const candidates = [
    itemIndex?.get(uniqueName),
    itemIndex?.get(canonicalPath(uniqueName)),
    componentIndex?.get(uniqueName),
    componentIndex?.get(canonicalPath(uniqueName)),
  ];
  const item = candidates.find((candidate) => {
    if (!Array.isArray(candidate?.drops) || candidate.drops.length === 0) return false;
    return candidate.drops.some((d) => !isFakeVendorPurchaseDrop(d));
  });
  if (!item) return null;

  const realDrops = item.drops.filter((d) => !isFakeVendorPurchaseDrop(d));
  if (realDrops.length === 0) return null;

  return sortSourcesByChanceInRotations(realDrops)
    .map((d) => ({
      type: 'drop',
      location: d.location,
      dropType: d.type,
      rarity: d.rarity,
      chance: d.chance,
    }));
}

export function getItemRecipe(uniqueName, displayName) {
  const item = itemIndex?.get(uniqueName) || itemIndex?.get(canonicalPath(uniqueName)) || (displayName ? itemNameIndex?.get(displayName.toLowerCase().trim()) : null);
  if (!item) return null;

  const components = (item.components || []).filter(c => !/^blueprint$/i.test((c.name || '').trim()));
  const isTrulyCraftable = (item.craftable === true && components.length > 0) || components.length > 0;
  
  if (!isTrulyCraftable) return null;

  const bpComponent = (item.components || []).find(c => /^blueprint$/i.test((c.name || '').trim()));
  const bpDrops = bpComponent?.drops || [];

  return {
    craftable: true,
    buildPrice: item.buildPrice ?? null,
    buildTime: item.buildTime ?? null,
    skipBuildTimePrice: item.skipBuildTimePrice ?? null,
    consumeOnBuild: item.consumeOnBuild ?? true,
    bpCost: item.bpCost ?? null,
    blueprintCost: item.excludeFromMarket ? null : item.bpCost ?? null,
    blueprintPlatinumCost: item.excludeFromMarket ? null : item.blueprintPlatinumCost ?? null,
    blueprintMarketEligible: item.excludeFromMarket !== true,
    blueprintDrops: bpDrops,
    marketCost: item.marketCost ?? null,
    itemCount: item.itemCount ?? 1,
    components: (item.components || []).map((c) => ({
      name: c.name,
      uniqueName: c.uniqueName,
      itemCount: c.itemCount ?? 1,
      drops: c.drops || [],
    })),
  };
}

export function getResourceLocation(name, uniqueName) {
  if (name) {
    const norm = name.trim().toLowerCase();
    if (RESOURCE_LOCATIONS[norm]) return RESOURCE_LOCATIONS[norm];
    const wf = WARFRAME_ACQUISITIONS[norm];
    if (wf?.general) return wf.general;
  }
  if (uniqueName) {
    const item = itemIndex?.get(uniqueName) || itemIndex?.get(canonicalPath(uniqueName));
    if (item?.location) return item.location;
    if (item?.name) {
      const norm = item.name.trim().toLowerCase();
      if (RESOURCE_LOCATIONS[norm]) return RESOURCE_LOCATIONS[norm];
      const wf = WARFRAME_ACQUISITIONS[norm];
      if (wf?.general) return wf.general;
    }
  }
  return null;
}

export function resolveComponentAcquisition(name, parentName) {
  if (!name) return null;
  const clean = name.trim();
  const normName = clean.toLowerCase();
  const normParent = (parentName || '').toLowerCase().trim();

  // 1. Direct open-world, planetary & verified item resource locations (O(1) hash lookup)
  if (RESOURCE_LOCATIONS[normName]) {
    return RESOURCE_LOCATIONS[normName];
  }

  // 2. Parent-specific Warframe / Weapon / Companion / Ship resolution (O(1) hash lookup)
  const wf = WARFRAME_ACQUISITIONS[normParent];
  if (wf) {
    if (normName.includes('neuroptics')) return wf.neuroptics || wf.general;
    if (normName.includes('chassis')) return wf.chassis || wf.general;
    if (normName.includes('systems')) return wf.systems || wf.general;
    if (normName.includes('blueprint')) return wf.blueprint || wf.general;
    if (normName.includes('avionics')) return wf.avionics || wf.general;
    if (normName.includes('fuselage')) return wf.fuselage || wf.general;
    if (normName.includes('engines')) return wf.engines || wf.general;
    if (normName.includes('harness') || normName.includes('wings')) return wf.general;
    if (normName.includes('casing') || normName.includes('engine') || normName.includes('capsule') || normName.includes('pod')) return wf.general;
    if (normName.includes('barrel') || normName.includes('receiver') || normName.includes('stock') || normName.includes('link')) return wf.general;
    if (normName.includes('blade') || normName.includes('handle') || normName.includes('guard') || normName.includes('hook') || normName.includes('hilt') || normName.includes('heatsink') || normName.includes('limb') || normName.includes('grip') || normName.includes('string')) return wf.general;
  }

  // 3. Full component name matching (e.g. "Zephyr Chassis" -> Tenno Lab, "Parallax Avionics" -> Zariman)
  const match = clean.match(/^(.+?)\s+(Neuroptics|Chassis|Systems|Blueprint|Avionics|Fuselage|Engines|Blade|Handle|Hilt|Barrel|Receiver|Stock|Link|String|Grip|Limb|Guard|Pouch|Stars|Casing|Engine|Capsule|Weapon Pod|Harness|Wings|Heatsink)(?:\s+Blueprint)?$/i);
  if (match) {
    const pName = match[1].toLowerCase().trim();
    const partType = match[2].toLowerCase();
    const entry = WARFRAME_ACQUISITIONS[pName];
    if (entry) {
      return entry[partType] || entry.general || null;
    }
  }

  // 4. Clan Dojo Research (O(1) hash lookup)
  const r = WIKI_RESEARCH[clean] || WIKI_RESEARCH[normName];
  if (r?.lab) {
    return `Clan Dojo (${r.lab} Research)`;
  }

  // 5. Syndicate / Pity Vendors (O(1) hash lookup)
  const v = WIKI_VENDORS[clean] || WIKI_VENDORS[normName];
  if (v?.length) {
    return `Vendor: ${v.join(', ')}`;
  }

  // 6. Direct Master general acquisition lookup
  const directWf = WARFRAME_ACQUISITIONS[normName];
  if (directWf?.general) {
    return directWf.general;
  }

  // 7. Verified Wiki Master Database (O(1) lookup across 1,598 wiki entries)
  if (wikiAcquisitionIndex?.has(normName)) {
    return wikiAcquisitionIndex.get(normName);
  }

  return null;
}

// True only for non-empty wiki text without leftover markup (Category:, ===, <!--, {{, lang links).
function usableOriginText(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  return !/Category:|^\s*=+|<!--|\{\{|\b[A-Z][a-z]:[A-Z][A-Za-z]/.test(value);
}

export function resolveBlueprintOrigin(displayName, resolvedRecipe) {
  if (!displayName) return null;
  const norm = displayName.toLowerCase().trim();
  const blueprintMarketEligible = resolvedRecipe?.blueprintMarketEligible !== false;

  // 1. Clan Dojo Research (O(1) hash lookup)
  const r = WIKI_RESEARCH[displayName] || WIKI_RESEARCH[norm];
  if (r?.lab) {
    const creditStr = blueprintMarketEligible && resolvedRecipe?.blueprintCost
      ? ` (${resolvedRecipe.blueprintCost.toLocaleString()} Credits)`
      : '';
    return `Clan Dojo Research: ${r.lab}${creditStr}`;
  }

  if (blueprintMarketEligible && resolvedRecipe?.blueprintPlatinumCost > 0) {
    return `Market Blueprint: ${Number(resolvedRecipe.blueprintPlatinumCost).toLocaleString()} Platinum`;
  }

  // 2. Warframe & Weapon Master Registry (O(1) hash lookup)
  const wf = WARFRAME_ACQUISITIONS[norm];
  if (usableOriginText(wf?.blueprint)) {
    return /^Blueprint\b/i.test(wf.blueprint) ? wf.blueprint : `Blueprint: ${wf.blueprint}`;
  }

  // 3. Enemy / Relic Drops on Blueprint
  if (resolvedRecipe?.blueprintDrops?.length) {
    const cleaned = resolvedRecipe.blueprintDrops;
    const names = cleaned.slice(0, 4).map(d => d.relicName || d.location || 'Drop');
    const remaining = cleaned.length - names.length;
    return `Blueprint Drops: ${names.join(', ')}${remaining > 0 ? ` (+${remaining} more)` : ''}`;
  }

  // 4. Verified Market Blueprint
  if (blueprintMarketEligible && resolvedRecipe?.blueprintCost) {
    return `Market Blueprint: ${resolvedRecipe.blueprintCost.toLocaleString()} Credits`;
  }

  // 5. Fallback to general master entry if present
  if (usableOriginText(wf?.general)) {
    return wf.general;
  }

  return null;
}

export function getIngredientDetails(ingredient, parentName) {
  if (!ingredient) return null;
  const key = ingredient.itemType;
  const item = itemIndex?.get(key) || itemIndex?.get(canonicalPath(key)) || (ingredient.name ? itemNameIndex?.get(ingredient.name.toLowerCase()) : null);
  
  const drops = getItemDrops(key) || (item?.drops?.length ? item.drops.map(d => ({ type: "drop", location: d.location, dropType: d.type, rarity: d.rarity, chance: d.chance })) : null);
  const componentAcq = resolveComponentAcquisition(ingredient.name || item?.name, parentName);

  return {
    location: item?.location || null,
    bpCost: item?.bpCost || null,
    marketCost: item?.marketCost || null,
    componentAcq: componentAcq || null,
    drops: drops || [],
  };
}

export function getWikiLink(dropIndexKey, displayName) {
  const name = displayName || dropIndexKey;
  if (!name) return { url: "https://wiki.warframe.com", isDirect: false };
  // isDirect: false means the target page was never confirmed to exist (no
  // verified per-item wiki source matched this item) - so this must be an
  // actual search query, not a guessed /w/Item_Name article slug. A guessed
  // slug for an item with no wiki page (e.g. a niche cosmetic never given
  // its own article) 404s regardless of the button being labeled "Search".
  return { url: `https://wiki.warframe.com/index.php?search=${encodeURIComponent(name.trim())}`, isDirect: false };
}

export function isCraftable(uniqueName) {
  const recipe = getItemRecipe(uniqueName);
  return !!(recipe && recipe.craftable && recipe.components && recipe.components.length > 0);
}

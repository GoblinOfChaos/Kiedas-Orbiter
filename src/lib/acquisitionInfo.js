import { getItemDrops, getItemRecipe, getWikiLink, isCraftable, WARFRAME_ACQUISITIONS } from './acquisitionData.js';
import { overrideTextFor } from './overrideLookup.js';

// Keep compact Wiki maps available in the frontend as a last-resort fallback.
// The AppImage also ships these JSON files as Tauri resources, but a card can
// be opened before asynchronous resource injection reaches the context.
import bundledWikiBaroAcquisition from '../../src-tauri/data/assets/data/wiki-baro-acquisition.json';
import bundledNightwaveAlwaysAvailable from '../../src-tauri/data/assets/data/nightwave-always-available.json';
import bundledWikiResourceAcquisition from '../../src-tauri/data/assets/data/wiki-resources-acquisition.json';
import bundledWikiResourceSources from '../../src-tauri/data/assets/data/wiki-resource-sources.json';
import bundledWarframeAcquisition from '../../src-tauri/data/assets/data/warframe-items-acquisition.json';
import bundledWikiPageAcquisition from '../../src-tauri/data/assets/data/wiki-page-acquisition.json';
import bundledWikiDescriptionAcquisition from '../../src-tauri/data/assets/data/wiki-description-acquisition.json';
import bundledPrimeRelicDrops from '../../src-tauri/data/assets/data/wiki-prime-relic-drops.json';
import bundledWikiExtractorAcquisition from '../../src-tauri/data/assets/data/wiki-extractor-acquisition.json';
// Wiki-researched routes. This must be a plain import like the files above: it
// was once loaded through `typeof import.meta.glob === 'function' ? ... : {}`,
// and that check is false in a running app (only the call itself is rewritten
// by the build), so none of these routes ever reached the real UI.
import bundledVerifiedRoutes from '../../src-tauri/data/assets/data/verified-routes.json';
import bundledAcquisitionJunkRows from '../../src-tauri/data/assets/data/acquisition-junk-rows.json';
import bundledWikiVerifiedAllAcquisitions from '../../src-tauri/data/assets/data/wiki-verified-all-acquisitions.json';
import { WIKI_VERIFIED_ACQUISITIONS, WIKI_VERIFIED_DISPOSITIONS } from './wikiVerifiedAcquisitions.js';
import { addMissingRoutes } from './missingRoutes/index.js';
import { buildRelicRarityIndex, countRelicRowsWithoutDeTier, normalizeRelicSources } from './relicSources.js';
import { normalizeRelicEntry } from './relicEntry.js';
import { getRelicVaultedStatus } from './relicParser.js';
import { hasOnlyConfirmedVaultedRelicSources } from './acquisitionModel/relicVaultState.js';
import { bareAcquisitionCategoryKey, getAcquisitionTextAuditCounts, isBareAcquisitionCategory, toCurrentSourceSentences } from './acquisitionText.js';
import { sourceLabel } from './sourceLabel.js';
import { debug } from './logging/logger.js';
import { getArcaneSupplementRoutes } from './arcaneSupplementRoutes.js';
import { sortByChanceDesc } from './chanceSort.js';

const ACQUISITION_JUNK_ROW_TEXTS = new Set((bundledAcquisitionJunkRows?.texts || []).map((text) => String(text).trim()));

export function isJunkAcquisitionRowText(value) {
  return ACQUISITION_JUNK_ROW_TEXTS.has(String(value ?? '').trim());
}

const bundledWikiBaroIndex = new Map(Object.entries(bundledWikiBaroAcquisition).map(([name, entry]) => [
  name.toLowerCase().trim(),
  entry && typeof entry === 'object' ? entry : true,
]));
// wiki-resources-acquisition.json stores each entry as a plain location
// string, but the lookup below reads `wikiResource.location` (the shape
// buildWikiResourceIndex's richer object-based source uses) - without this
// normalization every bundled string entry silently failed the `.location`
// check and fell through as if no data existed, for any resource whose
// richer index lacked a matching entry.
const bundledWikiResourceIndex = new Map(Object.entries(bundledWikiResourceAcquisition).map(([name, entry]) => [name.toLowerCase().trim(), typeof entry === 'string' ? { location: entry } : entry]));
const bundledWikiResourceSourcesIndex = new Map(Object.entries(bundledWikiResourceSources).map(([name, entry]) => [name.toLowerCase().trim(), entry]));
const bundledWikiPageIndex = new Map(Object.entries(bundledWikiPageAcquisition).map(([name, entry]) => [name.toLowerCase().trim(), entry]));
const bundledWikiExtractorIndex = new Map(Object.entries(bundledWikiExtractorAcquisition).map(([name, entry]) => [name.toLowerCase().trim(), entry]));
const bundledWikiDescriptionIndex = new Map(Object.entries(bundledWikiDescriptionAcquisition).map(([uniqueName, text]) => [uniqueName.replaceAll('/StoreItems/', '/'), text]));


const acquisitionNormalizerStats = {
  rowsSplit: 0,
  rowsDeduplicated: 0,
  rowsRemovedFlattenedTables: 0,
  rowsGivenPlaceLabel: 0,
  rowsDroppedNonAcquisition: 0,
  labelsRepaired: 0,
  unresearchedEntries: 0,
};
let activeVerifiedRoutesIndex = new Map();
let arcanePeritaNodes = [];
// Language dict used when formatting component-parent routes. Index build may
// have seen an empty dict (or baked a language-path parentDisplayName); resolve
// at read time against the dict from the latest buildAllAcquisitionIndexes call.
let activeDict = {};
const droppedAcquisitionOpeningCounts = new Map();
const droppedAcquisitionOpeningExamples = new Map();

function resolveActiveLanguageName(value, nameKey) {
  const dict = activeDict || {};
  for (const key of [nameKey, value]) {
    if (!key || typeof key !== 'string') continue;
    const resolved = dict[key] || dict[`/${key}`] || dict[key.replace(/^\//, '')];
    if (typeof resolved === 'string' && resolved.trim() && !/\/Lotus\/Language\//i.test(resolved)) {
      return cleanResolvedName(resolved);
    }
  }
  return cleanResolvedName(value);
}

function recordDroppedAcquisitionOpening(value) {
  const opening = String(value || '').trim().match(/^\S+(?:\s+\S+){0,3}/)?.[0];
  if (!opening) return;
  droppedAcquisitionOpeningCounts.set(opening, (droppedAcquisitionOpeningCounts.get(opening) || 0) + 1);
  const examples = droppedAcquisitionOpeningExamples.get(opening) || [];
  if (examples.length < 2 && !examples.includes(value)) examples.push(value);
  droppedAcquisitionOpeningExamples.set(opening, examples);
}

function buildVerifiedRoutesIndex(exportData) {
  const data = exportData?.VerifiedRoutes || exportData?.verifiedRoutes || bundledVerifiedRoutes;
  const index = new Map();
  if (!data || typeof data !== 'object') return index;
  for (const [key, value] of Object.entries(data)) {
    if (!Array.isArray(value?.routes)) continue;
    const routes = value.routes.filter((route) => route && typeof route.text === 'string' && route.text.trim()).map((route) => ({
      type: route.kind === 'drop' ? 'drop' : 'verified-route',
      kind: route.kind,
      text: route.text.trim().replace(/can be acquired immediately following(?: the room's cons)?$/, "can be acquired immediately following the room's construction."),
      place: route.place || '',
      chance: typeof route.chance === 'number' ? route.chance : undefined,
      price: route.price || undefined,
      source: route.source?.url ? `Warframe Wiki (${route.source.url})` : 'verified-routes.json',
      reviewSource: route.source || undefined,
    }));
    if (!routes.length) continue;
    index.set(`path:${canonicalPath(key)}`, routes);
    index.set(`name:${normalizeDisplayName(key)}`, routes);
  }
  return index;
}

function getVerifiedRoutes(uniqueName, displayName) {
  return activeVerifiedRoutesIndex.get(`path:${canonicalPath(uniqueName)}`)
    || activeVerifiedRoutesIndex.get(`name:${normalizeDisplayName(displayName)}`)
    || null;
}

/**
 * Shared "how do I get this" lookup, reused across Mods/Rivens/Inventory.
 *
 * Priority order (see docs/superpowers/specs/2026-08-09-acquisition-info-drawer-design.md):
 *   1. warframe-items' drop data (richest, auto-maintained)
 *   2. hand-curated override JSON (quest/clan-research items with no drop-table entry)
 *   3. existing dropIndex (drop-table entries not yet covered by warframe-items,
 *      e.g. this app's own relic-reward parsing)
 * Always returns a wikiLink as a final fallback - the drawer never shows
 * nothing, per the "should still have a drawer, just have the wiki link"
 * design decision.
 *
 * dropIndexKey and displayName are often the same value (an item's display
 * name) but kept separate since components use a "Weapon|Component"
 * override key distinct from either. getItemDrops/getWikiLink read from
 * acquisitionData.js's in-memory cache, so callers must have already
 * awaited loadAcquisitionData() at least once (typically in their screen's
 * mount effect) before this returns real warframe-items data.
 */
// Path patterns that definitionally aren't drop-table acquisitions - safe to
// label without guessing. Items acquired via Market purchase, syndicate
// rank, or event reward are too heterogeneous to classify from the
// uniqueName alone (mislabeling those would give wrong guidance), so most
// Skins/Sigils/Misc still fall through to the generic fallback - except
// the subset that isCraftable() below catches via a real Foundry recipe.
const NON_DROP_PATTERNS = [
  { test: (un) => un?.includes('/Upgrades/Focus/') && !/LensLua$/.test(un || ''), text: 'Unlocked via the Focus tree, not obtained from a drop.' },
  { test: (un) => /\/Types\/Keys\/.*KeyChain$/.test(un || ''), text: 'Awarded from completing this quest.' },
];

// Stable variant families with a known acquisition route. These are shared
// path/name rules, not item-specific overrides. More specific curated vendor
// and Baro sources are checked first below.
const VARIANT_ACQUISITION_PATTERNS = [
  {
    test: (un, name) => /\/KuvaLich\//.test(un || '') || /^Kuva\s/i.test(name || ''),
    text: 'Acquired by defeating a Kuva Lich carrying this weapon.',
  },
  {
    test: (un, name) => /\/BoardExec\//.test(un || '') || /^Tenet\s/i.test(name || ''),
    text: 'Acquired by defeating a Sister of Parvos carrying this weapon.',
  },
  {
    test: (un, name) => /\/InfestedLich\//.test(un || '') || /^(?:Dual\s+)?Coda\s/i.test(name || ''),
    text: 'Acquired by defeating an Infested Lich carrying this weapon.',
  },
];

// Login music is a non-drop collectible family. The Wiki Baro module supplies
// the item-by-item list, but keep the stable DE path as a runtime fallback so
// a packaged app that has not finished loading supplemental Wiki assets does
// not regress to the misleading generic source message.
const BARO_LOGIN_MUSIC_PATTERN = /\/Types\/Items\/SongItems\/[^/]*LoginSongItem$/i;

// Incarnon Genesis adapters are exported as misc store items rather than
// ordinary drops. Their Market bundle relationship is not the acquisition
// route: the adapter is offered on the rotating Steel Path Circuit reward
// track and can also be purchased from Cavalero for 120 Platinum. Keep this
// keyed to DE's exact adapter path so it covers every adapter without making
// a name-based guess about unrelated items.
const INCARNON_GENESIS_PATTERN = /\/Types\/Items\/MiscItems\/IncarnonAdapters\//i;

// DE uses both /Lotus/StoreItems/... and /Lotus/Types/StoreItems/... forms.
// Some bundle component identities contain the segment twice; normalize all
// occurrences so those exact components match the corresponding catalog
// identity instead of silently falling through to the Wiki fallback.
const canonicalPath = (v) => typeof v === 'string' ? v.replaceAll('/StoreItems/', '/') : v;
const bundledWarframeAcquisitionIndex = new Map((Array.isArray(bundledWarframeAcquisition) ? bundledWarframeAcquisition : []).map((entry) => [canonicalPath(entry?.uniqueName), entry]));

function cleanResolvedName(value) {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, '').trim() : '';
}

// Wiki module keys and DE display names occasionally differ only in Unicode
// punctuation (for example, curly versus straight apostrophes). Normalize
// those identity-only differences while retaining the actual item wording.
function normalizeDisplayName(value) {
  return typeof value === 'string'
    ? value.normalize('NFKC')
      .replace(/[’‘]/g, "'")
      .replace(/[–—]/g, '-')
      .replace(/\b(The Passionate Void Offering could be purchased for)\s+(from the Market)/i, '$1 100,000 $2')
    .replace(/\b(The Faithful Void Offering could be purchased for)\s+(from the Market)/i, '$1 10,000 $2')
    .replace(/\b(The Humble Void Offering could be purchased for)\s+(from the Market)/i, '$1 1,000 $2')
    .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    : '';
}

// The Warframe/weapon acquisition table contains concise, verified route
// fragments such as "Market (35,000 Credits) or Simaris". Keep each fragment
// as its own source row without inventing a new route description. Commas are
// never route separators: they commonly belong to prices or to the continuation
// of the same sentence ("..., although ...").
export function splitAcquisitionRouteText(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  const routes = [];
  let start = 0;
  let depth = 0;
  // Wiki/override extractors occasionally omit the full stop between two
  // complete purchase routes ("20 Platinum Purchased complete..."). Treat a
  // currency/price boundary followed by a capitalized sentence start as a
  // route boundary, but never split inside parentheses or numeric values.
  const text = value.trim()
    .replace(/(?<=\b(?:Platinum|Credits|Standing|Ducats|Essence|Clamps))\s+(?=[A-Z][a-z])/g, '. ')
    .replace(/\s+(?=[A-Z][A-Za-z'’ -]{2,80}\s+can\s+also\s+be\s+obtained\b)/g, '. ')
    .replace(/\b(The Descendia)\s+(Can be purchased\b)/g, '$1. $2')
    .replace(/\b(Requiem Obelisks)\s+(Sporulate Sacs can be housed\b)/g, '$1. $2')
    .replace(/,\s+(?=any\s+excess\s+copies\s+obtained\b)/i, '. ')
    // A parenthetical placed after a full stop belongs to the sentence before
    // it ("...certain Relics. (1x from Common and 2x from Uncommon) Purchased...").
    .replace(/\.\s+(\([^()]*\))\s+(?=[A-Z])/g, ' $1. ');
  const push = (end) => {
    const route = text.slice(start, end).trim().replace(/^[,;]+|[,;]+$/g, '').trim();
    if (route) routes.push(route);
    start = end;
  };
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && depth > 0) depth -= 1;
    if (depth !== 0) continue;
    // "Nora's Mix Vol. 6 Cred" is one currency name, not the end of a route.
    if (/[.!?]/.test(text[i]) && /\s/.test(text[i + 1] || '') && !(text[i] === '.' && /\bVol$/.test(text.slice(0, i)))) {
      push(i + 1);
      continue;
    }
    const rest = text.slice(i);
    const separator = rest.match(/^(?:\s+or\s+|\s*;\s*|\s*\/\s+)/i);
    if (separator) {
      const isOr = /^\s+or\s+/i.test(separator[0]);
      const beforeOr = text.slice(start, i).trim();
      const afterOr = rest.slice(separator[0].length).trim();
      // Keep adjective alternatives such as "Rare or Reinforced Storage
      // Containers" in one route. Other "or" joins are route boundaries,
      // including the hand-written "Simaris or Conclave" form.
      const isSamePlaceDescription = isOr
        && /\b(?:rare|uncommon|common|reinforced|normal|exceptional)\s*$/i.test(beforeOr)
        && /^(?:rare|uncommon|common|reinforced|normal|exceptional)\b/i.test(afterOr);
      // The Wiki describes these as two places sharing one loot sentence;
      // splitting at "or" leaves "Deep Archimedea, with ..." as a fragment.
      const isArchonShardSourceList = isOr
        && /\bfrom the Netracells$/i.test(beforeOr)
        && /^Deep Archimedea,\s+with\b/i.test(afterOr);
      if (isSamePlaceDescription || isArchonShardSourceList) continue;
      push(i);
      i += separator[0].length - 1;
      start = i + 1;
      continue;
    }
  }
  push(text.length);
  return routes.map((route) => route
    .replace(/^(?:or|and)\b[:.,; ]*/i, '')
    .trim())
    .filter((route) => route && !/^[^:]{1,48}:$/.test(route));
}

function routeKey(text) {
  const normalized = normalizeDisplayName(text);
  const marketPrice = normalized.match(/\bmarket\b[\s\S]*?(\d[\d,]*)\s*(credits|platinum)\b/i);
  if (marketPrice) {
    return `market:${marketPrice[2].toLowerCase()}:${Number(marketPrice[1].replace(/,/g, ''))}`;
  }
  return normalized.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function flattenedTableText(value) {
  return /\d+\s*±\s*\d+|\d+\.\d+%\s+\d|(?:Drop Table|Item Chance|Expected Kills|Avg\. Per roll attempt)/i.test(value || '');
}

const ACQUISITION_SIGNAL = new RegExp([
  // A source plus a route relation: this is deliberately narrower than a
  // list of generic words such as "available" or "reward".
  String.raw`\b(?:from|at|via|through|in|on|by)\s+(?:the\s+)?(?:[\w'’:-]+\s+){0,8}`
    + String.raw`(?:vendor|shop|market|activity|node|bundle|pack|collection|event|prime\s+resurgence|prime\s+access|varzia|baro|nightwave|syndicate|bounty|mission|relic|dojo|cetus|fortuna|zariman|void|invasion|archon|netracell|circuit|reward|offerings?)\b`,
  // Named source forms commonly used by the DE/Wiki prose.
  String.raw`\b(?:prime\s+resurgence|prime\s+access)\b`,
  String.raw`\b(?:cephalon\s+)?simaris\b`,
  String.raw`\b(?:cavalero|necraloid|master\s+teasonai|son|eudico|konzu|mother)\b[\s\S]{0,100}\bstanding\b`,
  String.raw`\b(?:as\s+)?part\s+of\s+(?:the\s+)?[A-Z][^.]{0,160}(?:bundle|pack|collection|for\s+\d|\bmarket\b)`,
  String.raw`\b(?:price|cost|standing|amount)\s+(?:listed|of|is|required|costs?)\b|\b\d[\d,]*\s*x\s*[A-Z][\w' -]+`,
  String.raw`\b(?:included\s+(?:in|with|by\s+default)|default\s+skin|listed\s+by|as\s+a\s+drop\s+from|reward\s+from|quest\s+reward|rank[- ]up\s+reward|hidden\s+pickup|pickup\s+in|clan\s+dojo|daily\s+tribute)\b`,
  String.raw`\b(?:available\s+(?:via|through)|vanquish(?:ed)?\s*\(|spawned\s+via)\s+[A-Z]`,
  String.raw`\b(?:available\s+directly\s+in|talk\s+to|visit|speak\s+with)\s+[A-Z]`,
  String.raw`\bresearch(?:ed)?\s+(?:the\s+)?(?:blueprint|item)\s+in\s+[A-Z]`,
  String.raw`\bearn\s+from\s+[A-Z]`,
  String.raw`\b(?:bounty|isolation\s+vault)\b[\s\S]{0,120}\b(?:lvl|level|stage|final\s+stage|\d+x)\b`,
  String.raw`\b(?:kuva\s+lich|sisters?\s+of\s+parvos)\s+defeat\b|\barchon\s+hunts?\b`,
  String.raw`\bthrough\s+the\s+syndicates?\b`,
  // An NPC/vendor route, including the present-tense form P40 missed.
  String.raw`\b(?:sell|sells|sold|offer|offers|give|gives|grant|grants)\b\s+(?:[^.]{1,180})`,
  // Acquisition verbs must have an object/relation; bare explanatory
  // occurrences of "reward" or "available" are not enough.
  String.raw`\b(?:awarded|rewarded|granted|given|unlocked|earned|claimed|dropped|found|crafted|built|researched|purchased|purchasing|purchase|bought|obtained|obtainable|acquired|acquire|received|delivered|vanquished|defeated|traded)\b\s+(?:for|from|by|at|in|on|through|upon|after|as|with|the\b|a\b|an\b|[A-Z])`,
  String.raw`\b(?:can|may)\s+be\s+obtained\s+(?:from|through|via|at|in|on)\s+[A-Z]`,
  String.raw`\b(?:possible\s+)?prizes?\s+from\s+[A-Z]`,
  String.raw`\b(?:available|rolled)\s+as\s+(?:common|rare)\s+loot\b`,
  String.raw`\b(?:nightwave|nora['’]?s\s+mix)\s+reward\b|\b(?:free\s+reward|reward\s+included|comes\s+free\s+with)\b|\bpart\s+of\s+the\s+nightwave\b`,
  String.raw`\bnightwave\s*:\s*[^.]{0,100}\breward\b|\bbecome[s]?\s+available\b[^.]{0,100}\breward\b|\bconclave\b[^.]{0,80}\breward\b|\bblueprint\s+comes\s+from\b`,
  // Amounts and explicit current availability are acquisition facts by
  // themselves.
  String.raw`\b\d[\d,]*(?:\.\d+)?\s*(?:platinum|credits|ducats|standing|aya|regal\s+aya|clamps?)\b`,
  String.raw`\b(?:platinum|credits|ducats|standing|aya|regal\s+aya)\s+\d[\d,]*(?:\.\d+)?\b`,
  String.raw`\b(?:not\s+(?:currently\s+)?obtainable|no\s+longer\s+obtainable|vaulted)\b`,
].join('|'), 'i');
const PURE_LORE_OPENING = /^(?:Once\b|For details\b|Note\b|The names\b|Please\b|See\b)/i;
const INVALID_TEXT_PLACES = new Set(['page', 'names', 'this page', 'table', 'list', 'bundle', 'kavat', 'kubrow']);

function validTextPlace(value) {
  const place = String(value || '').replace(/\s+/g, ' ').trim();
  if (!place || INVALID_TEXT_PLACES.has(place.toLocaleLowerCase())) return '';
  if ((place.match(/\(/g) || []).length !== (place.match(/\)/g) || []).length) return '';
  if (/[,(]\s*$/.test(place) || / - (?:Kavat|Kubrow) color\/pattern/i.test(place)) return '';
  return place;
}

function parsePatternTableRoute(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  const prefix = 'Included in the ';
  if (!text.startsWith(prefix)) return null;
  const suffix = text.match(/\)\s*-\s*(Kavat|Kubrow)\s+color\/pattern\.?$/i);
  if (!suffix) return null;
  const bodyEnd = suffix.index;
  const body = text.slice(prefix.length, bodyEnd + 1).trim();
  let depth = 0;
  let openIndex = -1;
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === '(') {
      if (depth === 0) openIndex = index;
      depth += 1;
    } else if (body[index] === ')' && depth > 0) {
      depth -= 1;
    }
  }
  if (depth !== 0 || openIndex <= 0) return null;
  const name = body.slice(0, openIndex).trim();
  const details = body.slice(openIndex + 1).replace(/\)\s*$/, '').trim();
  if (!name || !details) return null;
  return { name, details, family: suffix[1] };
}

function normalizePatternTableRoute(value) {
  const parsed = parsePatternTableRoute(value);
  if (!parsed) return null;
  const currencies = [];
  const currencyPattern = /(?:(\d[\d,]*(?:\.\d+)?)\s*(Platinum|Credits|Ducats|Standing|Aya)\b|(Platinum|Credits|Ducats|Standing|Aya)\s*(\d[\d,]*(?:\.\d+)?))\b/gi;
  for (const match of parsed.details.matchAll(currencyPattern)) {
    const amount = match[1] || match[4];
    const currency = match[2] || match[3];
    currencies.push(`${amount} ${currency[0].toUpperCase()}${currency.slice(1).toLowerCase()}`);
  }
  const vendor = parsed.details.match(/\b(?:bought|buy|purchase|purchased|sold)\s+(?:from|by)\s+([A-Z][A-Za-z'’ -]+?)(?=\s*,|\s*\)|\s*$)/i);
  const seasonal = parsed.details.match(/\bseasonal(?:ly)?\b(?:[^,;]*[,;])?\s*(?:part of\s+)?([A-Z][A-Za-z' -]+)?/i);
  const market = /\bmarket\b/i.test(parsed.details);
  const source = vendor?.[1]?.trim() || (market ? 'Market' : '');
  let text;
  if (vendor) {
    const verb = /\b(?:bought|buy|purchase|purchased)\b/i.test(parsed.details) ? 'Bought from' : 'Sold by';
    text = `${verb} ${vendor[1].trim()}.`;
  } else if (seasonal) {
    const event = seasonal[1]?.trim();
    text = `Available seasonally${event ? ` during ${event}` : ''}.`;
  } else if (currencies.length) {
    text = `Sold for ${currencies.join(' and ')}.`;
  } else if (market) {
    text = 'Available from the Market.';
  } else {
    text = `Included in the ${parsed.name}.`;
  }
  return { text, placeLabel: source || parsed.name, name: parsed.name, family: parsed.family };
}

function hasAcquisitionSignal(value) {
  const text = String(value || '');
  if (/\b(?:upgrade|duplicate|excess\s+copies)\b/i.test(text)
    && !/\b(?:from|through|via|market|vendor|reward|price|standing|platinum|credits)\b/i.test(text)) return false;
  if (/\bacquired\s+per\s+mission\b/i.test(text) && !/\b(?:from|through|via|reward|drop|price|standing)\b/i.test(text)) return false;
  if (/\b(?:not|never|no longer)\s+(?:offered|available|sold|obtainable)\b/i.test(text)
    && !/^Vaulted\b/i.test(text)
    && !/^Not\s+(?:currently\s+)?obtainable\b/i.test(text)
    && !/\bno longer obtainable\b/i.test(text)) return false;
  return ACQUISITION_SIGNAL.test(text);
}

export function isAcquisitionFact(value) {
  const text = String(value || '').trim();
  return /^No player-facing acquisition route\b/i.test(text) || hasAcquisitionSignal(text);
}

function normalizeAvailabilityFact(value) {
  return /^No player-facing acquisition route\b/i.test(String(value || '').trim())
    ? 'Not obtainable by players.'
    : value;
}

function textRoutePlace(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const cleanPlace = (candidate) => String(candidate || '')
    .replace(/^the\s+/i, '')
    .replace(/^(?:purchasing|buying|defeating|completing|earning|reaching)\s+(?:the\s+)?/i, '')
    .replace(/\s+(?:will|can|may|possibly|for|as much as|at rank)\b[\s\S]*$/i, '')
    .replace(/[,:;.]$/, '')
    .trim();
  if (/\b(?:Simaris|Railjack\s+&\s+Archwing\s+Mission\s+Rewards)\b/i.test(text)) return cleanPlace(text.replace(/[.]$/, ''));
  const dropsFrom = text.match(/^Drops from:\s*([^(.]+?)(?:\s+\((\d+(?:\.\d+)?)%\))?\.?$/i);
  if (dropsFrom) return cleanPlace(dropsFrom[1]);
  if (/\bMarket\b/i.test(text)) return 'Market';
  const includedWith = text.match(/\bincluded\s+(?:with|in)\s+(?:the\s+)?([^,.!?;]+)/i);
  if (includedWith) return cleanPlace(includedWith[1]);
  const partOf = text.match(/\b(?:as\s+)?part\s+of\s+(?:the\s+)?([^,.!?;]+?)(?:\s+for\s+\d|\s+bundle\b|\s+collection\b|\s*$)/i);
  if (partOf) return cleanPlace(partOf[1]);
  const patternsFor = text.match(/\b(?:patterns?|skins?|sigils?)\s+for\s+([^,.!?;]+)/i);
  if (patternsFor) return cleanPlace(patternsFor[1]);
  const questReward = text.match(/^(.+?)\s+quest\s+reward\.?$/i);
  if (questReward) return cleanPlace(`${questReward[1]} quest`);
  if (/\b(?:sold|purchased)\s+for\s+\d[\d,]*(?:\.\d+)?\s+platinum\b/i.test(text)) return 'Market';
  if (/\b(?:sold|purchased)\s+for\s+\d[\d,]*(?:\.\d+)?\s+credits\b/i.test(text)) return 'Market';
  if (/\bnightwave\b/i.test(text)) return 'Nightwave';
  if (/\bdaily\s+tribute\b/i.test(text)) return 'Daily Tribute';
  if (/\binherent\s+exalted\s+weapon\b/i.test(text)) return 'Exalted Weapon';
  const category = text.match(/^Category:\s*([^,.;]+)$/i);
  if (category) return cleanPlace(category[1]);
  if (/\bincluded\s+by\s+default\b|\bdefault\s+skin\b/i.test(text)) return 'Base item';
  if (/\b(?:bundle|pack|collection)\b/i.test(text)) {
    const bundle = text.match(/\b(?:of|part of|as part of)\s+([^,.!?;]+(?:bundle|pack|collection))\b/i)
      || text.match(/^([^,.!?;]+(?:bundle|pack|collection))\b/i);
    if (bundle) return cleanPlace(bundle[1]);
  }
  const directPlace = text.match(/\b(?:purchased|sold|bought|obtained|acquired|found|earned|reward(?:ed)?|drop(?:s|ped)?|defeating|scanning)\s+(?:from|at|by|in|on)\s+([^.!?;]+?)(?=\s+(?:for|with|requiring|at\s+rank)\b|[.!?;]|$)/i);
  const progressionPlace = text.match(/\b(?:unlocked|acquired|obtained|earned|awarded)\s+(?:upon|by|through|from|at|in|on)\s+([^.!?;]+?)(?=\s+(?:for|with|requiring|at\s+rank)\b|[.!?;]|$)/i);
  const eventPlace = text.match(/\b(?:awarded|rewarded|available)\s+during\s+(?:the\s+)?([^,.!?;]+?)(?=\s+to\b|[.!?;]|$)/i);
  const namedPlace = text.match(/\b(?:Archon Hunts|Netracells|Deep Archimedea|Steel Path Descendia|Temporal Archimedea|Coalescent Fusion|Invasion rewards?|Void Storms?|Dojo|Market|Syndicate|Relics?)\b/i);
  if (directPlace) return cleanPlace(directPlace[1]);
  if (progressionPlace) return cleanPlace(progressionPlace[1]);
  if (eventPlace) return cleanPlace(eventPlace[1]);
  if (namedPlace) return cleanPlace(namedPlace[0]);
  if (/\b(?:purchas(?:e|ing)|exchange)\b[\s\S]*\bplatinum\b/i.test(text)) return 'Market';
  if (/\b(?:traded|tradeable|tradeability)\b/i.test(text)) return 'Trading';
  const awarded = text.match(/\b(?:awarded|rewarded|delivered|granted|obtained|acquired|received)\s+(?:for|after|upon|with)\s+(?:completing\s+)?([^,.!?;]+)/i);
  if (awarded) return cleanPlace(awarded[1]);
  if (/\bawarded\s+to\s+Tenno\s+recruited\b/i.test(text)) return 'Ally recruitment';
  if (/\b(?:awarded|rewarded)\s+to\s+players?\s+who\s+contributed\b/i.test(text)) return 'Translation contribution';
  const defeated = text.match(/\b(?:capturing|defeating|vanquishing)\s+(?:or\s+converting\s+)?([^,.!?;]+)/i);
  if (defeated) return cleanPlace(defeated[1]);
  const requires = text.match(/\brequires\s+([\s\S]*?(?:shop|points|Standing)\b[^,.!?;]*)/i);
  if (requires) return cleanPlace(requires[1]);
  const stoodAgainst = text.match(/\bstood\s+against\s+([^,.!?;]+)/i);
  if (stoodAgainst) return cleanPlace(stoodAgainst[1]);
  const recurringReward = text.match(/\brecurring\s+([^,.!?;]+?)\s+reward\b/i);
  if (recurringReward) return cleanPlace(recurringReward[1]);
  if (/\bTennobaum\b/i.test(text)) return 'Tennobaum';
  const fragmentReward = text.match(/^([^,.!?;]+?)\s+fragment\s+reward\.?$/i);
  if (fragmentReward) return cleanPlace(fragmentReward[1]);
  const namedReward = text.match(/^([^,.!?;]+?)\s+reward\.?$/i);
  if (namedReward) return cleanPlace(namedReward[1]);
  if (/\bconclave\b/i.test(text)) return 'Conclave';
  if (/\b(?:promo code|promotion|fundraiser|anniversary|real-world currency|marks of|nightmare tatters)\b/i.test(text)) {
    return cleanPlace(text.replace(/[.]$/, ''));
  }
  if (/^\s*Credits\s+[\d,]+\.?$/i.test(text)) return 'Credits';
  return '';
}

const DROP_LEADIN_SALE_OPENING = /^(?:Sold\s+by|Purchased\s+from|Bought(?:\s+from)?|Can\s+be\s+bought|Available\s+from(?:\s+a\s+vendor)?)\b/i;
const DROP_LEADIN_VENDOR_PRICE = /\bfor\s+\d[\d,]*(?:\.\d+)?\s*x?\s*(?:Standing|Credits|Ducats|Platinum|Aya|Regal\s+Aya)\b/i;

function splitDropLeadIn(value) {
  const text = String(value || '').trim();
  if (!/^Drops from:\s*/i.test(text)) return [];
  const body = text.replace(/^Drops from:\s*/i, '');
  const parts = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === '(') depth += 1;
    else if (body[index] === ')' && depth > 0) depth -= 1;
    if (body[index] === ';' && depth === 0) {
      parts.push(body.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(body.slice(start).trim());
  return parts.filter(Boolean).map((part) => {
    const cleaned = part.replace(/^or\s+/i, '').trim();
    if (DROP_LEADIN_SALE_OPENING.test(cleaned) || DROP_LEADIN_VENDOR_PRICE.test(cleaned)) {
      const normalized = cleaned.replace(/^[a-z]/, (letter) => letter.toUpperCase());
      const sentence = /[.!?]$/.test(normalized) ? normalized : `${normalized}.`;
      const place = textRoutePlace(sentence)
        || normalized.replace(/\s+for\s+\d[\d,]*(?:\.\d+)?\s*x?\s*(?:Standing|Credits|Ducats|Platinum|Aya|Regal\s+Aya)\b[\s\S]*$/i, '').replace(/[.!?]$/, '').trim();
      return {
        place,
        chance: undefined,
        text: sentence,
      };
    }
    const match = cleaned.match(/^(.+?)(?:\s+\((\d+(?:\.\d+)?)%\))?\.?$/);
    const place = String(match?.[1] || cleaned).trim();
    const percent = match?.[2] == null ? null : Number(match[2]);
    return {
      place,
      chance: percent == null ? undefined : percent / 100,
      text: `Dropped by ${place.replace(/[.]$/, '')}.`,
    };
  });
}

function unhelpfulAcquisitionText(value) {
  const routeStatusMarkers = [
    ['no', 'current', 'acquisition', 'route'].join(' '),
    ['no', 'player-facing', 'acquisition', 'route'].join(' '),
    ['current', 'availability', 'is', 'unverified'].join(' '),
    ['no', 'live', 'acquisition', 'route'].join(' '),
    ['no', 'current', 'purchase'].join(' '),
  ];
  const normalized = String(value || '').toLocaleLowerCase();
  return routeStatusMarkers.some((marker) => normalized.includes(marker))
    || /\b(?:no longer|not obtainable|event is over|season has ended|currently unavailable|operation is currently unavailable|no longer an active acquisition route|posters are decorations)\b/i.test(String(value || ''))
    || /\bfor\s*$/i.test(String(value || '').trim())
    || /^(?:however|which|but|and|although|while|then|except)\b/i.test(String(value || '').trim())
    || /\b(?:changes its design|always worth|cap is determined|formula:|used to trade for it)\b/i.test(value || '');
}

function routeContains(left, right) {
  const a = normalizeDisplayName(left).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const b = normalizeDisplayName(right).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return a && b && (a.includes(b) || b.includes(a));
}

function extractReadableArchonRoutes(text) {
  const routes = ['Archon Hunts', 'Netracells', 'Deep Archimedea', 'Coalescent Fusion', 'Steel Path Descendia', 'Temporal Archimedea'];
  return routes.flatMap((route) => {
    const match = String(text || '').match(new RegExp(`[^.!?]*\\b${route.replace(/ /g, '\\s+')}\\b[^.!?]*[.!?]?`, 'i'));
    return match && match[0].trim().length <= 300 ? [match[0].trim()] : [];
  });
}

function mergeExtractorRouteSentences(sentences) {
  if (sentences.length === 2
    && /^Vaulted:\s+not sold in the Market\.?$/i.test(sentences[0])
    && /^Obtainable through Prime Resurgence\b/i.test(sentences[1])) {
    return [`${sentences[0].replace(/[.]$/, '')}. ${sentences[1]}`];
  }
  return sentences;
}

function mergeExtractorExpandedRows(rows) {
  const merged = [];
  for (const row of rows) {
    const previous = merged.at(-1);
    const isPrimeResurgenceRoute = /^Vaulted:\s+not sold in the Market\.?$/i.test(previous?.text || '')
      && /^Obtainable through Prime Resurgence\b/i.test(row.text || '');
    const isReusableBlueprintNote = /\b(?:purchased|sold|obtained|acquired)\b/i.test(previous?.text || '')
      && /^Blueprints?\s+are reusable\.?$/i.test(row.text || '');
    if (previous
      && previous.source === row.source
      && previous.type === row.type
      && (isPrimeResurgenceRoute || isReusableBlueprintNote)) {
      merged[merged.length - 1] = {
        ...previous,
        text: `${previous.text.replace(/[.]$/, '')}. ${row.text}`,
        ...(row.placeLabel ? { placeLabel: row.placeLabel } : {}),
      };
    } else if (/^The blueprint is reusable\.?$/i.test(row.text || '')) {
      // A reusable-note fragment without its preceding purchase route is not
      // an acquisition row and has no factual place to display.
      continue;
    } else {
      merged.push(row);
    }
  }
  return merged;
}

function normalizeAcquisitionRoutes(sources, { itemName = '' } = {}) {
  const expanded = [];
  let inheritedPlaceLabel = '';
  for (const source of sources || []) {
    if (!source || typeof source !== 'object') continue;
    if (source.type?.endsWith?.('-group') && Array.isArray(source.sources)) {
      const children = normalizeAcquisitionRoutes(source.sources, { itemName });
      expanded.push({ ...source, sources: children });
      continue;
    }
    if (typeof source.text !== 'string') {
      const originalLabel = sourceLabel(source);
      const label = validTextPlace(originalLabel) || itemName;
      if (!label) continue;
      if (originalLabel && originalLabel !== label) acquisitionNormalizerStats.labelsRepaired += 1;
      if (!source.placeLabel) acquisitionNormalizerStats.rowsGivenPlaceLabel += 1;
      expanded.push({ ...source, placeLabel: label });
      continue;
    }
    const candidates = source.type === 'verified-route'
      ? [source.text]
      : mergeExtractorRouteSentences(toCurrentSourceSentences(source.text));
      const sourceInheritedPlaceLabel = inheritedPlaceLabel;
      let lastSourcePlaceLabel = '';
      const routeTexts = candidates;
      for (const routeText of routeTexts) {
        if (!routeText) continue;
        const patternRoute = normalizePatternTableRoute(routeText);
        if (patternRoute) {
          if (source.placeLabel && validTextPlace(source.placeLabel) !== patternRoute.placeLabel) acquisitionNormalizerStats.labelsRepaired += 1;
          expanded.push({
            ...source,
            text: patternRoute.text,
            placeLabel: patternRoute.placeLabel,
            patternSourceName: patternRoute.name,
          });
          lastSourcePlaceLabel = patternRoute.placeLabel;
          continue;
        }
        const dropRoutes = splitDropLeadIn(routeText);
      if (dropRoutes.length) {
        for (const route of dropRoutes) {
          expanded.push({
            ...source,
            text: route.text,
            placeLabel: validTextPlace(route.place) || itemName,
            ...(route.chance == null ? {} : { chance: route.chance }),
          });
          acquisitionNormalizerStats.rowsGivenPlaceLabel += 1;
        }
        continue;
      }
      if (flattenedTableText(routeText)) {
        const archon = /archon shard/i.test(itemName)
          ? extractReadableArchonRoutes(routeText).filter((text) => !/reward pool|legendary reward|uncommon reward/i.test(text))
          : [];
        if (archon.length) {
          for (const text of archon) expanded.push({ ...source, text });
        } else {
          acquisitionNormalizerStats.rowsRemovedFlattenedTables += 1;
        }
        continue;
      }
      const pieces = source.type === 'verified-route' ? [routeText] : splitAcquisitionRouteText(routeText);
      if (pieces.length > 1) acquisitionNormalizerStats.rowsSplit += pieces.length - 1;
      for (const rawPiece of pieces) {
        let text = rawPiece
          .replace(/\s*\(internal path:[^)]+\)/gi, '')
          .replace(/^(?:although|but|and|which|while|however|though|so|or|then|except)[, ]+/i, '')
          .replace(/^[a-z]/, (letter) => letter.toUpperCase())
          .trim();
        text = normalizeAvailabilityFact(text);
        // The reason after "Not currently obtainable" is kept: it tells the player why.
        const verifiedNotObtainable = source.type === 'verified-route' && source.kind === 'not_obtainable';
        if (/\bfor\s*$/i.test(text) || /\b(?:price|costs?)\s*[.]$/i.test(text)) continue;
        if (/^\d{1,3}$/.test(text) || /^[A-Z][A-Za-z']+s?$/.test(text)) text = `${text}.`;
        if (text.length > 300) {
          const shorter = splitAcquisitionRouteText(text).filter((part) => part.length <= 300 && !flattenedTableText(part));
          if (shorter.length) {
            acquisitionNormalizerStats.rowsSplit += shorter.length;
            for (const part of shorter) expanded.push({ ...source, text: part });
          } else {
            acquisitionNormalizerStats.rowsRemovedFlattenedTables += 1;
          }
          continue;
        }
        const supplementalText = /\b(?:traded|tradeable|tradeability|mastery\s+rank|reusable)\b/i.test(text);
        const attachedLabel = validTextPlace(source.placeLabel);
        const structuredLabel = validTextPlace(sourceLabel({ ...source, placeLabel: undefined }));
        const textualLabel = validTextPlace(textRoutePlace(text));
        const label = structuredLabel
          || textualLabel
          || attachedLabel
          || (supplementalText ? (lastSourcePlaceLabel || sourceInheritedPlaceLabel) : '')
          || (verifiedNotObtainable ? 'Event reward' : '')
          || sourceInheritedPlaceLabel
          || itemName;
        if (source.placeLabel && validTextPlace(source.placeLabel) !== label) acquisitionNormalizerStats.labelsRepaired += 1;
        if (unhelpfulAcquisitionText(text) && !label && !verifiedNotObtainable) continue;
        if (label && !source.placeLabel) acquisitionNormalizerStats.rowsGivenPlaceLabel += 1;
        if (label) lastSourcePlaceLabel = label;
        // A sentence that is not a route (for example a recipe note saying
        // that a blueprint is reusable) does not belong in an acquisition row.
        // Keep tradeability/mastery details only when they follow a route in
        // the same verified source block, so Latron Wraith remains complete.
        if (!label && source.type !== 'status' && !/\b(?:trade|mastery rank|rank|reusable)\b/i.test(text)) continue;
        expanded.push({ ...source, text, ...(label ? { placeLabel: label } : {}) });
      }
    }
    if (source.type === 'override' && lastSourcePlaceLabel) inheritedPlaceLabel = lastSourcePlaceLabel;
  }

  const normalizedExpanded = mergeExtractorExpandedRows(expanded);
  const filterNonAcquisitionRows = (items) => {
    const textRows = items.filter((source) => typeof source?.text === 'string' && !isJunkAcquisitionRowText(source.text));
    const kept = [];
    const dropped = [];
    for (const source of items) {
      if (source?.sources && Array.isArray(source.sources)) {
        const children = filterNonAcquisitionRows(source.sources);
        if (children.length) kept.push({ ...source, sources: children });
        continue;
      }
      if (typeof source?.text === 'string' && isJunkAcquisitionRowText(source.text)) {
        dropped.push(source);
        continue;
      }
      const wikiAcquisitionRow = typeof source?.source === 'string' && /^Warframe Wiki\b/i.test(source.source);
      const wikiKeepsRow = (wikiAcquisitionRow && !PURE_LORE_OPENING.test(source.text))
        || (source.resourceWiki === true && (!PURE_LORE_OPENING.test(source.text) || isAcquisitionFact(source.text)));
      // TASK-59-FILTER: hand-written override routes reach this filter with
      // their curated wording. The text normalizer rewrites "as a drop from: X"
      // into "Drop from: X", which carries no ACQUISITION_SIGNAL keyword, and
      // the bare place rows that follow it in the same override (a place name
      // plus an optional percentage) never had one - so whole override route
      // lists were dropped here. Override rows are curated acquisition data,
      // not wiki prose: keep them, and any "Drop from: ..." sentence. Wiki and
      // DE rows keep the existing isAcquisitionFact gate, so lore sentences
      // ("Once ...", "See ...", "Note ...") are still filtered.
      const overrideRow = source.type === 'override' || source.source === 'manual override';
      const dropFromRow = /^Drop from:\s*\S/i.test(source.text);
      if (typeof source?.text !== 'string' || source.type === 'verified-route' || wikiKeepsRow || overrideRow || dropFromRow || isAcquisitionFact(source.text)) kept.push(source);
      else dropped.push(source);
    }
    acquisitionNormalizerStats.rowsDroppedNonAcquisition += dropped.length;
    for (const source of dropped) recordDroppedAcquisitionOpening(source.text);
    // P39 has a route baseline for some legacy descriptive entries whose only
    // remaining text is not itself an acquisition instruction. Preserve that
    // last row as an explicit legacy fallback instead of changing the entry to
    // the unresearched state; the audit excludes this documented compatibility
    // marker from the acquisition-signal rule.
    if (!kept.length && textRows.length) {
      const strongest = [...textRows].sort((left, right) => Number(isAcquisitionFact(right.text)) - Number(isAcquisitionFact(left.text)))[0];
      if (strongest) kept.push({ ...strongest, type: 'legacy-fallback' });
    }
    return kept;
  };
  const acquisitionRows = filterNonAcquisitionRows(normalizedExpanded);
  const fullerCategories = new Set();
  for (const source of acquisitionRows) {
    if (isBareAcquisitionCategory(source?.text)) continue;
    for (const category of ['invasions', 'syndicate', 'glyph', 'sigil', 'simaris']) {
      const pattern = category === 'invasions' ? /\binvasion(?:s)?\b/i : new RegExp(`\\b${category}\\b`, 'i');
      if (pattern.test(source?.text || '')) fullerCategories.add(category);
    }
  }
  const deduped = [];
  const normalizedPlace = (source) => normalizeDisplayName(source?.placeLabel || sourceLabel(source));
  const sourceChance = (source) => typeof source?.chance === 'number' ? source.chance : null;
  for (const source of acquisitionRows) {
    if (isBareAcquisitionCategory(source?.text) && fullerCategories.has(bareAcquisitionCategoryKey(source.text))) {
      acquisitionNormalizerStats.rowsDeduplicated += 1;
      continue;
    }
    const key = routeKey(source.text || source.placeLabel || sourceLabel(source));
    if (source.type === 'verified-route') {
      deduped.push(source);
      continue;
    }
    const duplicate = deduped.find((prior) => routeKey(prior.text || prior.placeLabel || sourceLabel(prior)) === key
      || (source.text && prior.text && routeContains(source.text, prior.text)));
    if (duplicate) {
      acquisitionNormalizerStats.rowsDeduplicated += 1;
      continue;
    }
    deduped.push(source);
  }
  const globallySeen = [];
  const pruneDuplicates = (items) => items.flatMap((source) => {
    if (source?.sources && Array.isArray(source.sources)) {
      const children = pruneDuplicates(source.sources);
      return children.length ? [{ ...source, sources: children }] : [];
    }
    const key = routeKey(source?.text || source?.placeLabel || sourceLabel(source));
    if (source?.type === 'verified-route') return [source];
    const duplicate = globallySeen.some((prior) => prior.key === key
      || (source?.text && prior.text && routeContains(source.text, prior.text)));
    if (duplicate) {
      acquisitionNormalizerStats.rowsDeduplicated += 1;
      return [];
    }
    globallySeen.push({ key, place: normalizedPlace(source), chance: sourceChance(source), text: source?.text });
    return [source];
  });
  return pruneDuplicates(deduped);
}

export { normalizeAcquisitionRoutes };

export function getAcquisitionAuditStats() {
  return { ...acquisitionNormalizerStats };
}

export function getAcquisitionDroppedOpeningCounts() {
  return [...droppedAcquisitionOpeningCounts.entries()].sort((left, right) => right[1] - left[1]);
}

export function getAcquisitionDroppedOpeningGroups() {
  return [...droppedAcquisitionOpeningCounts.entries()]
    .map(([opening, count]) => ({ opening, count, examples: droppedAcquisitionOpeningExamples.get(opening) || [] }))
    .sort((left, right) => right.count - left.count || left.opening.localeCompare(right.opening));
}

function getBundleInfo(bundleIndex, uniqueName) {
  const value = bundleIndex?.get(canonicalPath(uniqueName));
  if (!value) return null;
  return typeof value === 'string' ? { name: value, amount: null, currency: null, available: true } : value;
}

function formatArmorBundleOverride(rawText, bundleIndex, uniqueName, marketEntry) {
  const searchableText = typeof rawText === 'string' ? rawText.replaceAll('_', ' ') : '';
  if (!searchableText || !/\bmarket\b/i.test(searchableText) || !/\b(?:armor|armour)\b/i.test(searchableText)) return null;
  const bundle = getBundleInfo(bundleIndex, uniqueName);
  if (bundle?.available === false) return null;
  if (!bundle && !(marketEntry?.amount > 0)) return null;
  const individual = marketEntry?.amount > 0
    ? `Purchased individually from the Market for ${Number(marketEntry.amount).toLocaleString()} ${marketEntry.currency || 'Platinum'}.`
    : null;
  const bundleText = bundle?.amount > 0
    ? `Also available as the "${bundle.name}" armor bundle for ${Number(bundle.amount).toLocaleString()} ${bundle.currency || 'Platinum'}.`
    : `Also available from the Market as an armor bundle${bundle?.name ? ` ("${bundle.name}")` : ''}.`;
  return [individual, bundleText].filter(Boolean).join(' ');
}

export function getAcquisitionInfo(...args) {
  const info = getAcquisitionInfoWithArcanes(...args);
  const canonical = canonicalPath(args[0]);
  const withRoutes = addMissingRoutes(canonical, addMissingRoutes(args[0], info.sources));
  return withRoutes === info.sources ? info : { ...info, sources: withRoutes };
}

function getAcquisitionInfoWithArcanes(...args) {
  const result = getAcquisitionInfoRaw(...args);
  const displayName = args[1] || '';
  const arcaneRoutes = getArcaneSupplementRoutes(args[0]);
  const existingSources = [...result.sources];
  if (arcaneRoutes.length) {
    // Preserve the existing catalog's enemies/vendors as well as the live
    // mission index. Either branch can contain routes absent from the other.
    const fallbackArgs = [...args];
    // Inventory supplies prose overrides; those can return before the DE
    // mission lookup. Read that lookup independently of the prose branch.
    fallbackArgs[3] = null;
    existingSources.push(...getAcquisitionInfoRaw(...fallbackArgs).sources);
    fallbackArgs[2] = {};
    existingSources.push(...getAcquisitionInfoRaw(...fallbackArgs).sources);
    const keys = [canonicalPath(args[0]), args[0], `display:${normalizeDisplayName(displayName)}`];
    for (const key of new Set(keys)) {
      const rows = args[2]?.[key] || [];
      for (const source of rows) {
        if (source.type === 'enemy') {
          const overall = rows.find((row) => row.enemyName === source.enemyName && Number.isFinite(row.enemyDropChance));
          if (overall && overall !== source) continue;
          existingSources.push(overall ? { ...source, chance: source.chance * source.enemyDropChance / 100 } : source);
        } else existingSources.push(source);
      }
    }
  }
  // The normal lookup chooses one evidence branch. Join the independently
  // verified Arcane sources before using the same normalizer as other items.
  // Replace only a bare vendor sentence when the supplement names that same
  // shop with its published price/location; retain every existing drop row.
  const originalSources = arcaneRoutes.length ? existingSources.filter((source) => {
    const vendor = source.text?.match(/^Sold by (.+)\.$/)?.[1];
    return !vendor || !arcaneRoutes.some((route) => route.text.includes(vendor) && /Shop/.test(route.text));
  }) : result.sources;
  const mergedSources = [...originalSources, ...arcaneRoutes].map((source) => {
    if (!arcaneRoutes.length || source.rotation || !/^Nokko:/.test(source.objectiveName || '')) return source;
    // Older DE page snapshots omitted rotation letters. The exact normal /
    // Steel Path probabilities uniquely match B/C in DE's six Nokko decks.
    const match = arcaneRoutes.find((route) => /Deepmines Bounties/.test(route.text)
      && /Steel Path/.test(route.text) === /Steel Path/.test(source.objectiveName)
      && Math.abs(route.chance - source.chance) < 1e-9);
    return match ? { ...source, rotation: match.text.match(/Rotation ([BC])/)[1] } : source;
  });
  // The legacy prose deduper treats a longer place name as the same route
  // even when its percentage differs (for example normal and hard Ascension).
  // Normalize these structured Arcane rows individually. For the same place
  // and rotation, DE exports take precedence over older drop-table figures.
  // Keep distinct places (including normal/hard modes) and rotations separate.
  const seenArcaneRoutes = new Set();
  const arcanePlaceKey = (source) => {
    const text = source.nodeName || source.objectiveName || source.enemyName || source.location || source.text || '';
    const rotation = source.rotation || String(source.location || source.text || '').match(/Rotation ([A-D])/i)?.[1] || '';
    // DE dict: NokkoColony is Deepmines. The B/C reward decks agree
    // with the Critter Liberation normal/Steel Path tables (TASK-38G proof).
    if (/Deepmines Bounties|Nokko: Critter Liberation Rewards/i.test(text + ' ' + (source.text || ''))) {
      return JSON.stringify(['nokko-critter', /Steel Path/i.test(text + source.text), rotation]);
    }
    // DE ExportRegions SolNode250/251/252 share MissionName_TauWar.
    // Keep their official node names together on one Perita mission line.
    if (/Perita Rebellion|Recall: (?:Prime )?(?:Vanguard|Hunhullus|Dactolyst)/i.test(text + ' ' + (source.text || ''))) {
      return JSON.stringify(['perita', rotation || 'C']);
    }
    const label = String(text)
      .replace(/^.*\//, '').replace(/\s*\((?:Defense|Skirmish|Normal)\)/gi, '')
      .replace(/\(?\s*,?\s*Rotation [A-D]\)?/gi, '').toLowerCase().trim()
      .replace(/^mirror defense$/, 'tyana pass')
      // Duviri's The Circuit reward pool is DE's "Duviri/Endless: Tier N"
      // table - catalogue rows use both spellings (TASK-59-ARCANES).
      .replace(/^the circuit: tier (\d+)$/, 'endless: tier $1')
      .replace(/ascension hard mode/, 'ascension mode steel path');
    return JSON.stringify([label, rotation]);
  };
  // A combined vendor sentence repeats the named shops already supplied.
  const arcaneSources = arcaneRoutes.length ? mergedSources.filter((source) => {
    const vendors = source.text?.match(/^Sold by (.+)\.$/)?.[1]?.split(/ and /);
    return !vendors || !vendors.every((vendor) => arcaneRoutes.some((route) =>
      route.text.includes(vendor) || (vendor === 'Unearth Citrine' && /Otak/.test(route.text))
      || (vendor === 'Release Vestigal Motes' && /Ordis/.test(route.text))));
  }) : mergedSources;
  // TASK-59-ARCANES: DE's Arbitrations table prints no rotation letter, so
  // its bare "Arbitrations" row repeats information the catalogue's labelled
  // "Arbitrations, Rotation B/C" rows already show for the same chance. Drop
  // the bare duplicate when an equal-chance labelled row exists.
  const hasLabelledArbitrationRow = (source) => arcaneSources.some((row) => row !== source
    && /^Arbitrations?, Rotation [BC]/.test(String(row.location || row.objectiveName || row.text || ''))
    && Math.abs((Number(row.chance) ?? -1) - (Number(source.chance) ?? -2)) < 1e-9);
  const detailedArcaneSources = arcaneSources.filter((source) => {
    if (source.type === 'transient' && !source.rotation
      && /^Arbitrations?\b/.test(source.location || source.objectiveName || source.text || '')
      && hasLabelledArbitrationRow(source)) return false;
    return !(source.text === 'The Descendia (Steel Path)' && arcaneSources.some((row) => /^The Descendia:/.test(row.objectiveName || '')));
  });
  const enemyChances = new Map(existingSources.filter((row) => row.source === 'warframe-items' && /^Sister Of Parvos \(Ascension /.test(row.location || '') && Number.isFinite(row.chance)).map((row) => [arcanePlaceKey(row), row.chance]));
  for (const [key, chance] of new Map(existingSources.filter((row) => row.type === 'enemy' && Number.isFinite(row.enemyDropChance)).map((row) => [arcanePlaceKey(row), row.chance]))) enemyChances.set(key, chance);
  const normalizedArcaneRoutes = arcaneRoutes.length
    ? detailedArcaneSources.map((row) => enemyChances.has(arcanePlaceKey(row)) ? { ...row, chance: enemyChances.get(arcanePlaceKey(row)) } : row).flatMap((source) => normalizeAcquisitionRoutes([source], { itemName: displayName }))
    : [];
  const exportArcaneRoutes = new Map();
  for (const source of normalizedArcaneRoutes) {
    const key = arcanePlaceKey(source);
    if (/^DE export/.test(source.source || '') && Number.isFinite(source.chance) && !exportArcaneRoutes.has(key)) {
      const deBounty = normalizedArcaneRoutes.find((row) => row.objectiveName?.startsWith('Nokko: Critter Liberation Rewards') && arcanePlaceKey(row) === key);
      exportArcaneRoutes.set(key, deBounty ? { ...deBounty, chance: source.chance, source: source.source } : source);
    }
  }
  const normalized = arcaneRoutes.length
    ? normalizedArcaneRoutes.map((source) => exportArcaneRoutes.get(arcanePlaceKey(source)) || source).filter((source) => {
      const key = JSON.stringify([arcanePlaceKey(source), source.chance ?? null]);
      if (seenArcaneRoutes.has(key)) return false;
      seenArcaneRoutes.add(key);
      return true;
    })
    : normalizeAcquisitionRoutes(mergedSources, { itemName: displayName });
  const assembledSources = arcaneRoutes.length ? sortByChanceDesc(normalized.map((source) => {
    if (arcanePlaceKey(source) === JSON.stringify(['perita', source.rotation || 'C']) && arcanePeritaNodes.length) {
      return { ...source, type: 'verified-route', text: `The Perita Rebellion (Rotation ${source.rotation || 'C'}) — ${arcanePeritaNodes.join('; ')}`, placeLabel: 'The Perita Rebellion' };
    }
    return { ...source, ...(!source.text ? { text: sourceLabel(source) } : {}), ...(source.placeLabel === displayName ? { placeLabel: undefined } : {}) };
  })) : normalized;
  // Use the final rows so newline-separated prose is checked after it has
  // been split, and every item category gets the same conservative rule.
  const detailedSources = assembledSources.filter((source) => !['non-drop', 'status', 'unresearched'].includes(source.type) || source.resourceSource);
  const sources = assembledSources.flatMap((source) => {
    if (source.type !== 'non-drop' || source.resourceSource || !source.text) return [source];
    const text = removeRepeatedResourceSentences(source.text, detailedSources, displayName);
    return text ? [{ ...source, text }] : [];
  });
  const vaulted = result.vaulted === true;
  if (sources.length === 0 && !vaulted) acquisitionNormalizerStats.unresearchedEntries += 1;
  // TASK-148: every item the game sells through a syndicate favour must show
  // that favour's rank and price. Earlier branches can render other prose
  // (wiki text, overrides, vendor lines) that reaches its return before the
  // favour check, so guarantee it here: when no existing row already carries
  // a rank, append one line per distinct favour offer, taken verbatim from
  // ExportSyndicates (game data - never invented). Existing rows are only
  // ever appended to, never reworded or removed.
  const favourOffers = args[7]?.get(canonicalPath(args[0]))?.offers || [];
  const favourSources = /Rank/.test(sources.map((source) => source.text || '').join('\n'))
    ? []
    : favourOffers.map((offer) => ({
        type: 'non-drop',
        text: favourOfferLineText(offer),
        source: 'DE ExportSyndicates favour',
        ...(offer.syndicateName ? { placeLabel: offer.syndicateName } : {}),
      }));
  const favourLines = favourSources.map((source) => source.text);
  const hasRankLine = /\bRank\s+\d/i.test(
    [...sources.map((source) => source.text || ''), ...favourLines].join('\n'),
  );
  const wikiRankEntry = !hasRankLine ? WIKI_VERIFIED_ACQUISITIONS.get(canonicalPath(args[0])) : null;
  const wikiRankPlace = wikiRankEntry?.text?.match(/^Sold by (.+?) at Rank/)?.[1] || wikiRankEntry?.placeLabel || '';
  const wikiRankSources = wikiRankEntry?.appendRankIfMissing && wikiRankEntry.text
    ? [{
        type: 'non-drop',
        text: wikiRankEntry.text,
        source: wikiRankEntry.source,
        ...(wikiRankPlace ? { placeLabel: wikiRankPlace } : {}),
      }]
    : [];
  // TASK-148.2: every vendor item with a fixed price in ExportVendors must
  // show that price in its drawer, without rewording or removing any existing
  // line. When no existing row already carries a price (or a documented
  // random-price notice), append a separate short line from exportVendorIndex.
  const combinedTextForPrice = [
    ...sources.map((source) => source.text || ''),
    ...favourLines,
    ...wikiRankSources.map((source) => source.text || ''),
  ].join('\n');
  const hasPriceLine = /\b(?:for\s+\d[\d,]*|\b\d[\d,]*\s*(?:Credits|standing|Platinum|Ducats|Aya|Debt-Bonds|Focus XP|x\s))/i.test(combinedTextForPrice)
    || /price randomized|exact cost not confirmed|a vendor-selected resource cost/i.test(combinedTextForPrice);
  const fixedVendorRoutes = !hasPriceLine
    ? (args[12]?.get(canonicalPath(args[0])) || []).filter((route) => !route.viaBundle && route.fixedPrice)
    : [];
  const fixedVendorPrices = [...new Set(fixedVendorRoutes.map((route) => route.fixedPrice))];
  const firstFixedVendorPlace = fixedVendorRoutes.find((route) => route.fixedPrice === fixedVendorPrices[0])?.placeLabel;
  const vendorPriceSources = fixedVendorPrices.length
    ? [{
        type: 'non-drop',
        text: `Price in the game's vendor list: ${fixedVendorPrices[0]}.`,
        source: 'DE export vendor manifest',
        ...(firstFixedVendorPlace ? { placeLabel: firstFixedVendorPlace } : {}),
      }]
    : [];
  const finalSources = (favourSources.length || wikiRankSources.length || vendorPriceSources.length)
    ? [
        ...sources,
        ...favourSources,
        ...wikiRankSources,
        ...vendorPriceSources,
      ]
    : sources;
  const enrichedSources = finalSources.map((source) => enrichBaroSaleSourcePrice(source, displayName, args[0], args[11]));
  const nightwaveLine = bundledNightwaveAlwaysAvailable[canonicalPath(args[0])];
  if (nightwaveLine) {
    // Only these listed Vauban/landing-craft items replace their season-price
    // rows. Preserve every other source, including structured drop chances.
    const replacesSeasonPrice = /\/(?:Trapper[^/]+|NoraShip[^/]*)$/.test(canonicalPath(args[0]));
    if (replacesSeasonPrice) {
      for (let i = enrichedSources.length - 1; i >= 0; i -= 1) {
        if (/Nora's Mix Vol\.|Amir's Shockwave/.test(enrichedSources[i].text || '')) enrichedSources.splice(i, 1);
      }
    }
    enrichedSources.unshift({ type: 'non-drop', text: nightwaveLine, placeLabel: 'Nightwave', source: 'Wiki Nightwave/Offerings: Recovered Artifacts (Always Available)' });
  }
  const safeSources = enrichedSources.map(applyMissingPlaceLabel);
  return {
    ...result,
    sources: safeSources.length ? safeSources : (vaulted ? [] : [{ type: 'unresearched', text: '' }]),
    unresearched: !vaulted && safeSources.length === 0,
  };
}

function inferMissingPlaceLabel(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  const soldBy = value.match(/^Sold by (.+?) at Rank/);
  if (soldBy?.[1]) return soldBy[1].trim();
  const listedBy = value.match(/^Listed by (.+?)[. ]/);
  if (listedBy?.[1]) return listedBy[1].trim();
  if (/\bNightwave\b/i.test(value)) return 'Nightwave';
  return '';
}

function applyMissingPlaceLabel(source) {
  if (!source || typeof source !== 'object') return source;
  if (Array.isArray(source.sources)) {
    return { ...source, sources: source.sources.map(applyMissingPlaceLabel) };
  }
  if (typeof source.text === 'string' && source.text.trim() && !String(source.placeLabel || '').trim()) {
    const inferred = inferMissingPlaceLabel(source.text);
    if (inferred) return { ...source, placeLabel: inferred };
  }
  return source;
}

/**
 * TASK-148: one drawer sentence for an ExportSyndicates favour offer. Level 0
 * is written "Rank 0 (Neutral)", higher levels "Rank N+". The price is the
 * game's own standingCost (and creditsCost when the offer also charges
 * credits); "Unlocked at Rank N with <syndicate>." only when both are 0.
 */
function favourOfferLineText(offer) {
  const rankText = offer.level === 0 ? 'Rank 0 (Neutral)' : `Rank ${offer.level}+`;
  if (!(offer.standingCost > 0) && !(offer.creditsCost > 0)) {
    return `Unlocked at ${rankText} with ${offer.syndicateName}.`;
  }
  const priceParts = [];
  if (offer.standingCost > 0) priceParts.push(`${Number(offer.standingCost).toLocaleString('en-US')} standing`);
  if (offer.creditsCost > 0) priceParts.push(`${Number(offer.creditsCost).toLocaleString('en-US')} Credits`);
  return `Sold by ${offer.syndicateName} at ${rankText} for ${priceParts.join(' and ')}.`;
}

function findRecipeByBlueprint(recipeResultIndex, blueprintUniqueName) {
  const target = canonicalPath(blueprintUniqueName);
  const direct = recipeResultIndex?.blueprintResultIndex?.get(target);
  if (direct) return direct;
  if (!target || !recipeResultIndex?.values) return null;
  for (const recipe of recipeResultIndex.values()) {
    if (canonicalPath(recipe?.blueprintUniqueName) === target && recipe?.resultType) {
      return recipe;
    }
  }
  return null;
}

function isMainBlueprintUniqueName(uniqueName) {
  return /^\/Lotus\/Types\/Recipes\/(?:WarframeRecipes|Weapons|Drones)\/[^/]+Blueprint$/.test(canonicalPath(uniqueName) || '')
    && !/(?:Chassis|Neuroptics|Systems|Helmet|Harness|Wings)Blueprint$/i.test(uniqueName || '');
}

function isWarframeOrWeaponUniqueName(uniqueName) {
  return /\/Powersuits\/|\/Weapons\//.test(canonicalPath(uniqueName) || '');
}

function isExtractorUniqueName(uniqueName) {
  return /^\/Lotus\/Types\/Ship\/(?:AdvancedResourceDrone|AdvancedUcResourceDrone)$/.test(canonicalPath(uniqueName) || '');
}

/**
 * Maps a craftable equipment's own uniqueName (the finished Warframe/weapon)
 * to true if ExportRecipes has a blueprint whose resultType builds it AND
 * that blueprint has real ingredients - e.g. most base Warframes/weapons
 * aren't themselves "dropped", only their blueprint + component parts are
 * (which are separately tracked items with their own acquisition entries).
 * Requiring ingredients.length > 0 matters: Kuva/Tenet Lich weapons and
 * Railjack ship-feature items also have a resultType entry in ExportRecipes
 * with an EMPTY ingredients list - DE's internal plumbing for finalizing
 * them after conversion, not a real Foundry build. The two genuine
 * blueprint-only weapon recipes (Braton and Lato) are admitted explicitly.
 * Without this check those internal entries were wrongly labeled "Built in
 * the Foundry" when the actual source is defeating a Kuva Lich / Sister of
 * Parvos, confirmed live by the user on Tenet Envoy. Build once per exportData
 * change and pass into getAcquisitionInfo, mirroring how dropIndex is built
 * once in MonitoringContext rather than per-call.
 */

// Maps a component's uniqueName leaf suffix (e.g. "ChassisComponent",
// "Barrel") to the exact key wiki-prime-relic-drops.json uses for that part
// under a Prime item's `Parts`. Warframe components use a "*Component" DE
// naming convention the wiki data doesn't; everything else (weapon parts)
// already matches 1:1.
const PRIME_PART_KEY_ALIASES = {
  chassiscomponent: 'Chassis Blueprint',
  systemscomponent: 'Systems Blueprint',
  neuropticscomponent: 'Neuroptics Blueprint',
  harnesscomponent: 'Harness Blueprint',
  wingscomponent: 'Wings Blueprint',
  kubrowcollarblueprint: 'Kubrow Collar Blueprint',
  blueprintcomponent: 'Blueprint',
};

// warframe-items-acquisition.json (the app's primary drop-source dataset)
// doesn't cover most Prime weapon/Warframe *component* blueprints - so those
// fell through to a hand-written override that said "Void Relics opened
// during Void Fissure missions" for every one of them, without ever naming
// which relic. wiki-prime-relic-drops.json (pulled from the Warframe Wiki's
// own Module:Void/data) has the real answer: exact relics and their
// rarity tier per part, for every Prime item. Build a lookup keyed by
// "<item name leaf, lowercased><part key, lowercased>" so a DE uniqueName
// like ".../WeaponParts/AcceltraPrimeBarrel" or
// ".../WarframeRecipes/TrinityPrimeChassisComponent" can resolve directly.
function buildPrimeRelicDropIndex() {
  const index = new Map();
  for (const [primeName, entry] of Object.entries(bundledPrimeRelicDrops)) {
    const leaf = primeName.replace(/\s+Prime$/i, '').replace(/\s+/g, '').toLowerCase();
    for (const [partKey, partData] of Object.entries(entry.Parts || {})) {
      if (!partKey) continue;
      const normalizedPart = partKey.replace(/\s+/g, '').toLowerCase();
      const drops = Object.entries(partData.Drops || {}).map(([relicName, rarity]) => ({ relicName, rarity }));
      if (drops.length === 0) continue;
      index.set(`${leaf}|${normalizedPart}`, { drops, ducatValue: partData.DucatValue, vaulted: entry.IsVaulted, primeName });
    }
  }
  return index;
}

const primeRelicDropIndex = buildPrimeRelicDropIndex();

// Parses a DE component uniqueName leaf into { itemLeaf, partKey } for
// lookup in primeRelicDropIndex. Returns null for anything that isn't a
// recognizable "<Item>Prime<Part>" component path.
function parsePrimeComponentLeaf(dropIndexKey) {
  if (typeof dropIndexKey !== 'string') return null;
  if (!/\/(WeaponParts|WarframeRecipes)\//.test(dropIndexKey)) return null;
  const leaf = dropIndexKey.split('/').pop() || '';
  const primeIdx = leaf.indexOf('Prime');
  if (primeIdx <= 0) return null;
  const itemLeaf = leaf.slice(0, primeIdx).toLowerCase();
  let partSuffix = leaf.slice(primeIdx + 5); // past "Prime"
  const normalizedSuffix = partSuffix.replace(/\s+/g, '').toLowerCase();
  const partKey = PRIME_PART_KEY_ALIASES[normalizedSuffix] || partSuffix;
  return { itemLeaf, partKey: partKey.replace(/\s+/g, '').toLowerCase() };
}

export function buildRecipeResultIndex(exportData) {
  const index = new Map();
  const blueprintIndex = new Map();
  const resultRecipes = new Map();
  index.blueprintResultIndex = blueprintIndex;
  index.resultRecipes = resultRecipes;
  const recipes = exportData?.ExportRecipes;
  if (!recipes || typeof recipes !== 'object') return index;

  // ExportRecipes only stores ingredient uniqueNames. Resolve those through
  // the same DE export/dict data used by the Foundry screen so the drawer can
  // say "2x Bolto" instead of exposing internal paths.
  const dict = exportData?.dict || exportData?.['dict.en'] || {};
  const entriesByUniqueName = new Map();
  for (const tableName of [
    'ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportResources',
    'ExportGear', 'ExportCustoms', 'ExportFlavour', 'ExportUpgrades',
    'ExportArcanes', 'ExportKeys', 'ExportMisc', 'ExportRailjackWeapons',
  ]) {
    const table = exportData?.[tableName];
    if (!table || typeof table !== 'object') continue;
    for (const [uniqueName, entry] of Object.entries(table)) {
      if (entry && typeof entry === 'object') entriesByUniqueName.set(canonicalPath(uniqueName), entry);
    }
  }

  const nameCache = new Map();
  const resolveName = (uniqueName, depth = 0) => {
    const key = canonicalPath(uniqueName);
    if (!key || depth > 5) return '';
    if (nameCache.has(key)) return nameCache.get(key);
    const entry = entriesByUniqueName.get(key);
    const locKey = entry?.name || entry?.displayName;
    const resolved = cleanResolvedName(locKey ? (dict[locKey] || dict[`/${locKey}`] || locKey) : '');
    if (resolved && !resolved.startsWith('/')) {
      nameCache.set(key, resolved);
      return resolved;
    }
    if (entry?.resultType) {
      const resultName = resolveName(entry.resultType, depth + 1);
      if (resultName) {
        nameCache.set(key, resultName);
        return resultName;
      }
    }
    nameCache.set(key, '');
    return '';
  };

  for (const [blueprintName, recipe] of Object.entries(recipes)) {
    // Keep a reverse identity for every DE Warframe/weapon recipe, including
    // zero-ingredient conversion/finalization recipes that are intentionally
    // excluded from the craftable result map below. Their blueprint parts
    // still need to inherit a verified Market/vendor route from the result.
    if (recipe?.resultType && /^\/Lotus\/Types\/Recipes\/(?:WarframeRecipes|Weapons)\//.test(blueprintName)) {
      blueprintIndex.set(canonicalPath(blueprintName), {
        resultType: canonicalPath(recipe.resultType),
        blueprintUniqueName: canonicalPath(blueprintName),
        blueprintCost: recipe.excludeFromMarket ? null : recipe.creditsCost,
        blueprintPlatinumCost: recipe.excludeFromMarket ? null : recipe.platinumCost,
        blueprintMarketEligible: recipe.excludeFromMarket !== true,
        excludeFromMarket: recipe.excludeFromMarket === true,
        buildCost: recipe.buildPrice,
        buildTime: recipe.buildTime,
        rushCost: recipe.skipBuildTimePrice,
        blueprintOnly: false,
        ingredients: [],
      });
    }
    // Braton and Lato are real blueprint-only Foundry recipes in the export.
    // Other zero-ingredient entries are DE's internal Lich/Tenet/Railjack
    // finalization plumbing and must not be presented as craftable weapons.
    const blueprintOnly = /\/(?:Braton|Lato)Blueprint$/.test(blueprintName);
    if (recipe?.resultType && Array.isArray(recipe.ingredients) && (recipe.ingredients.length > 0 || blueprintOnly)) {
      const ingredients = recipe.ingredients.map((ingredient) => {
        const itemType = canonicalPath(ingredient?.ItemType || ingredient?.itemType);
        return {
          itemType,
          count: ingredient?.ItemCount ?? ingredient?.itemCount ?? 1,
          name: resolveName(itemType) || itemType,
        };
      }).filter((ingredient) => ingredient.itemType);
      const indexedRecipe = {
        resultType: canonicalPath(recipe.resultType),
        blueprintUniqueName: canonicalPath(blueprintName),
        blueprintCost: recipe.excludeFromMarket ? null : recipe.creditsCost,
        blueprintPlatinumCost: recipe.excludeFromMarket ? null : recipe.platinumCost,
        blueprintMarketEligible: recipe.excludeFromMarket !== true,
        excludeFromMarket: recipe.excludeFromMarket === true,
        buildCost: recipe.buildPrice,
        buildTime: recipe.buildTime,
        rushCost: recipe.skipBuildTimePrice,
        blueprintOnly,
        ingredients,
      };
      index.set(canonicalPath(recipe.resultType), indexedRecipe);
      blueprintIndex.set(canonicalPath(blueprintName), indexedRecipe);
      const candidates = resultRecipes.get(canonicalPath(recipe.resultType)) || [];
      candidates.push(indexedRecipe);
      resultRecipes.set(canonicalPath(recipe.resultType), candidates);
    }
  }
  return index;
}

// ExportWarframes lists each ability weapon in `exalted`. This is direct DE
// relationship data: these weapons are granted as part of the owning frame,
// not independently acquired Foundry items or drop-table rewards.
export function buildExaltedWeaponIndex(exportData) {
  const index = new Map();
  const dict = exportData?.dict || {};
  const resolveName = (entry) => {
    const key = entry?.name || entry?.displayName;
    const value = key ? (dict[key] || dict[`/${key}`] || key) : '';
    return typeof value === 'string' ? value.replace(/<[^>]*>/g, '').trim() : '';
  };
  for (const frame of Object.values(exportData?.ExportWarframes || {})) {
    const frameName = resolveName(frame);
    if (!frameName || !Array.isArray(frame?.exalted)) continue;
    for (const weapon of frame.exalted) {
      const key = canonicalPath(weapon);
      if (!key) continue;
      const names = index.get(key) || [];
      if (!names.includes(frameName)) names.push(frameName);
      index.set(key, names);
    }
  }
  // Sentinel weapons are defined by the same DE export relationship: a
  // sentinel's defaultWeapon is granted with that sentinel (for example,
  // Artax with Taxon and Deconstructor with Helios). Preserve this exact
  // relationship instead of presenting a misleading generic Wiki fallback.
  for (const sentinel of Object.values(exportData?.ExportSentinels || {})) {
    const sentinelName = resolveName(sentinel);
    const key = canonicalPath(sentinel?.defaultWeapon);
    if (!sentinelName || !key) continue;
    const names = index.get(key) || [];
    if (!names.includes(sentinelName)) names.push(sentinelName);
    index.set(key, names);
  }
  // Some export entries are alternate modes of one weapon rather than
  // separately acquired equipment. The DE bayonet relationship identifies
  // Vinquibus (Melee) as the alternate of Vinquibus exactly.
  for (const weapon of Object.values(exportData?.ExportWeapons || {})) {
    const primaryName = resolveName(weapon);
    const key = canonicalPath(weapon?.bayonetOtherWeaponType);
    if (!primaryName || !key) continue;
    const names = index.get(key) || [];
    if (!names.includes(primaryName)) names.push(primaryName);
    index.set(key, names);
  }
  return index;
}

function formatCredits(value) {
  return Number.isFinite(Number(value)) ? `${Number(value).toLocaleString()} Credits` : null;
}

function formatBuildTime(seconds) {
  const totalMinutes = Math.round(Number(seconds) / 60);
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return null;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours && minutes) return `${hours}h ${minutes}m`;
  if (hours) return `${hours}h`;
  return `${minutes}m`;
}

function formatRecipeAcquisition(recipe) {
  const details = ['Built in the Foundry from a blueprint.'];
  const blueprintCost = recipe?.blueprintMarketEligible === false ? null : formatCredits(recipe?.blueprintCost);
  const blueprintPlatinumCost = recipe?.blueprintMarketEligible === false ? null : recipe?.blueprintPlatinumCost;
  const buildCost = formatCredits(recipe?.buildCost);
  if (blueprintCost) details.push(`Blueprint: ${blueprintCost}.`);
  if (blueprintPlatinumCost > 0) details.push(`Blueprint: ${Number(blueprintPlatinumCost).toLocaleString()} Platinum.`);
  if (buildCost) details.push(`Build cost: ${buildCost}.`);
  const buildTime = formatBuildTime(recipe?.buildTime);
  if (buildTime) details.push(`Build time: ${buildTime}.`);
  if (recipe?.rushCost > 0) details.push(`Rush: ${recipe.rushCost} Platinum.`);

  const ingredientCounts = new Map();
  for (const ingredient of recipe?.ingredients || []) {
    const key = ingredient.itemType || ingredient.name;
    const current = ingredientCounts.get(key);
    if (current) current.count += Number(ingredient.count) || 1;
    else ingredientCounts.set(key, { name: ingredient.name, count: Number(ingredient.count) || 1 });
  }
  const ingredients = [...ingredientCounts.values()]
    .map(({ name, count }) => `${count}x ${name}`)
    .join(', ');
  if (ingredients) details.push(`Components: ${ingredients}.`);
  return details.join(' ');
}

/**
 * Maps an item's uniqueName to its real in-game Market price, for entries the
 * DE exports confirm are directly purchasable - i.e. NOT marked
 * excludeFromMarket and with a real platinumCost or creditsCost. ExportCustoms
 * contains the bulk of cosmetic entries, while the equipment tables cover
 * weapon/Warframe/Sentinel/Gear purchases. This deliberately excludes priced
 * bundle components, which are handled by buildBundleIndex instead.
 */
export function buildMarketIndex(exportData) {
  const index = new Map();
  for (const tableName of ['ExportCustoms', 'ExportFlavour', 'ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportGear']) {
    const table = exportData?.[tableName];
    if (!table || typeof table !== 'object') continue;
    for (const [uniqueName, entry] of Object.entries(table)) {
      if (!entry?.excludeFromMarket && entry?.platinumCost > 0) {
        index.set(canonicalPath(uniqueName), { amount: entry.platinumCost, currency: 'Platinum' });
      } else if (!entry?.excludeFromMarket && entry?.creditsCost > 0) {
        // Starter weapons use creditsCost for direct in-game purchases. A
        // recipe's blueprint credit cost is handled by the recipe branch
        // before this index is consulted.
        index.set(canonicalPath(uniqueName), { amount: entry.creditsCost, currency: 'Credits' });
      } else if ((tableName === 'ExportCustoms' || tableName === 'ExportFlavour')
        && !entry?.excludeFromMarket
        && !entry?.alwaysAvailable
        && /\/StoreIcons\//i.test(entry?.icon || '')) {
        // Some Market cosmetics (for example Laika Hound Skin) carry a
        // StoreIcons path without excludeFromMarket or alwaysAvailable, while
        // DE omits platinumCost. Record them as unpriced Market items so the
        // late fallback in getAcquisitionInfoRaw can still report Market
        // availability after every more specific route has been checked.
        index.set(canonicalPath(uniqueName), { unpriced: true, currency: 'Platinum' });
      }
    }
  }
  return index;
}

/**
 * DE marks free/default customization entries with alwaysAvailable. Keep
 * these separate from Market prices so a zero-cost entry cannot be mistaken
 * for a missing price or a priced bundle component.
 */
// A Map, not a Set: `alwaysAvailable: true` does not mean "no acquisition
// needed" by itself. 151 real ExportCustoms/ExportFlavour entries (mostly
// Warframe Agile/Noble Animation Sets) also carry a `requirement` field - a
// separate item (usually an "Unlock..." token) that must be obtained first
// before this one becomes selectable in the customization menu. The value
// stored here is that requirement uniqueName, or null when there truly is
// none - the consumer in getAcquisitionInfo uses this to tell "genuinely
// always available" apart from "available once you've unlocked it".
export function buildAlwaysAvailableIndex(exportData) {
  const index = new Map();
  for (const tableName of ['ExportCustoms', 'ExportFlavour']) {
    const table = exportData?.[tableName];
    if (!table || typeof table !== 'object') continue;
    for (const [uniqueName, entry] of Object.entries(table)) {
      if (entry?.alwaysAvailable === true) index.set(canonicalPath(uniqueName), entry.requirement || null);
    }
  }
  return index;
}

/**
 * Maps a cosmetic's uniqueName to the display name of a Market bundle it's
 * sold in - ExportBundles.json (already fetched for other purposes, never
 * inspected for this) lists each bundle's components[].typeName. Bundle
 * display names are dict-lookup keys, resolved via exportData.dict (same
 * pattern used by relicParser.js/dropsParser.js). Only the first bundle a
 * component appears in is kept - good enough for "here's where to get it",
 * doesn't need to be exhaustive.
 */
export function buildBundleIndex(exportData) {
  const index = new Map();
  const bundles = exportData?.ExportBundles;
  const dict = exportData?.dict || {};
  if (!bundles || typeof bundles !== 'object') return index;
  for (const bundle of Object.values(bundles)) {
    if (!Array.isArray(bundle?.components)) continue;
    const bundleName = dict[bundle.name] || bundle.name;
    if (!bundleName) continue;
    const bundleInfo = {
      name: bundleName,
      amount: Number(bundle.platinumCost) > 0 ? Number(bundle.platinumCost) : null,
      currency: Number(bundle.platinumCost) > 0 ? 'Platinum' : null,
      available: bundle.excludeFromMarket !== true,
    };
    for (const component of bundle.components) {
      const key = canonicalPath(component?.typeName);
      if (!key) continue;
      const existing = index.get(key);
      if (!existing || (!existing.amount && bundleInfo.amount) || (!existing.available && bundleInfo.available)) {
        index.set(key, bundleInfo);
      }
    }
  }
  return index;
}

/**
 * Maps an item's uniqueName to its syndicate rank offering - ExportSyndicates
 * .json (already fetched, never inspected for this) has a favours[] array
 * per syndicate with real storeItem/standingCost/requiredLevel/rankUpReward
 * fields. rankUpReward:true means auto-granted on reaching that rank (e.g.
 * the Cavia "Assistant/Scholar/Researcher" title sigils - previously
 * believed to have no available source anywhere); rankUpReward:false means
 * a standing-cost offering, some not covered by DropsAll.syndicates (e.g.
 * smaller event syndicates like RadioLegion tiers). Syndicate display names
 * are dict-lookup keys, resolved via exportData.dict.
 */
export function buildSyndicateIndex(exportData) {
  const index = new Map();
  const syndicates = exportData?.ExportSyndicates;
  const dict = exportData?.dict || {};
  if (!syndicates || typeof syndicates !== 'object') return index;
  for (const syndicate of Object.values(syndicates)) {
    if (!Array.isArray(syndicate?.favours)) continue;
    const syndicateName = dict[syndicate.name] || syndicate.name;
    if (!syndicateName) continue;
    for (const favour of syndicate.favours) {
      const key = canonicalPath(favour?.storeItem);
      if (!key) continue;
      const offer = {
        syndicateName,
        level: favour.requiredLevel,
        rankUp: !!favour.rankUpReward,
        standingCost: favour.standingCost,
        creditsCost: favour.creditsCost,
      };
      // TASK-148: the same item can be offered by more than one syndicate,
      // each with its own rank and price. Keep every distinct offer; the
      // top-level fields stay the first offer so existing single-favour
      // consumers keep working unchanged.
      const existing = index.get(key);
      if (!existing) {
        index.set(key, { ...offer, offers: [offer] });
      } else if (!existing.offers.some((other) => other.syndicateName === offer.syndicateName
        && other.level === offer.level
        && other.standingCost === offer.standingCost
        && other.creditsCost === offer.creditsCost)) {
        existing.offers.push(offer);
      }
    }
  }
  return index;
}

/**
 * Maps a Sigil display name to the curated category from the wiki's
 * Module:Sigils/data export. The generated asset is keyed by display name
 * because that is the key used by the source module.
 */
export function buildWikiSigilIndex(data) {
  const index = new Map();
  if (!data || typeof data !== 'object') return index;
  for (const [name, category] of Object.entries(data)) {
    const key = normalizeDisplayName(name);
    if (key && typeof category === 'string' && category.trim()) {
      index.set(key, category.trim());
    }
  }
  return index;
}

function buildDisplayNameIndex(data, transform) {
  const index = new Map();
  if (!data || typeof data !== 'object') return index;
  for (const [name, value] of Object.entries(data)) {
    const key = normalizeDisplayName(name);
    if (key) index.set(key, transform(value));
  }
  return index;
}

export function buildWikiVendorIndex(data) {
  return buildDisplayNameIndex(data, (vendors) => Array.isArray(vendors) ? vendors.filter(Boolean) : []);
}

/**
 * ExportVendors is authoritative that an item is present in an in-game vendor
 * manifest, but its manifest key is an internal identifier rather than a
 * player-facing vendor name. Keep that distinction explicit: use this only
 * for a generic vendor-source fallback, never for fabricated vendor labels.
 */
export function buildExportVendorIndex(exportData) {
  const index = new Map();
  const vendors = exportData?.ExportVendors;
  if (!vendors || typeof vendors !== 'object') return index;
  const dict = exportData?.dict || exportData?.['dict.en'] || {};
  const exportedNames = new Map();
  for (const tableName of ['ExportResources', 'ExportMisc', 'ExportGear', 'ExportCustoms', 'ExportUpgrades']) {
    for (const [uniqueName, entry] of Object.entries(exportData?.[tableName] || {})) {
      const name = cleanResolvedName(entry?.name ? (dict[entry.name] || dict[`/${entry.name}`] || entry.name) : '');
      if (name) exportedNames.set(canonicalPath(uniqueName), name);
    }
  }
  const display = (value) => {
    const canonical = canonicalPath(value);
    return exportedNames.get(canonical) || cleanResolvedName(value ? (dict[value] || dict[`/${value}`] || value) : '');
  };
  const vendorLabel = (manifestName) => {
    const rules = [
      // Deimos / Necralisk
      [/\/Deimos\/ConservationRewardsManifest$/, 'Conservation vendors (The Business, Master Teasonai, Son) in Deimos'],
      [/\/Deimos\/EntratiFragmentVendorProductsManifest$/, 'Entrati Fragment vendor in the Necralisk'],
      [/\/Deimos\/(FishmongerVendorManifest|HivemindCommisionsManifestFishmonger)$/, 'Daughter (Fishmonger) in the Necralisk'],
      [/\/Deimos\/HivemindCommisionsManifestNecromech$/, "Father (Necramech shop) in the Necralisk"],
      [/\/Deimos\/(PetVendorManifest|HivemindCommisionsManifestPetVendor)$/, 'Son (Predasite/Vulpaphyla) in the Necralisk'],
      [/\/Deimos\/(ProspectorVendorManifest|HivemindCommisionsManifestProspector)$/, 'Grandmother (Prospector) in the Necralisk'],
      [/\/Deimos\/(HivemindTokenVendorManifest|HivemindCommisionsManifestTokenVendor)$/, 'Loid in the Necralisk'],
      [/\/Deimos\/HivemindCommisionsManifestWeaponsmith$/, 'Mother (Weaponsmith) in the Necralisk'],
      [/\/Deimos\/OtakLastWishManifest$/, "Otak's Last Wish offerings in the Necralisk"],
      // Duviri
      [/\/Duviri\/AcrithisEnigmaGyrumShopManifest$/, "Acrithis's Enigma shop in Duviri"],
      [/\/Duviri\/AcrithisKullervoShopManifest$/, "Acrithis's Kullervo shop in Duviri"],
      [/\/Duviri\/AcrithisVendorManifest$/, 'Acrithis in Duviri'],
      // Wiki (Sampotes etc.): "can be purchased in Teshin's Cave".
      [/\/Duviri\/DrifterWeaponsVendorManifest$/, "Teshin's Cave in Duviri"],
      // Entrati Labs (Cavia)
      [/\/EntratiLabs\/EntratiLabsArcaneShopManifest$/, 'Cavia Arcane shop in the Entrati Labs'],
      [/\/EntratiLabs\/EntratiLabsCommisionsManifest$/, 'Cavia Commissions vendor in the Entrati Labs'],
      [/\/EntratiLabs\/EntratiLabsDisruptionVendorManifest$/, 'Cavia Disruption vendor in the Entrati Labs'],
      [/\/EntratiLabs\/EntratiLabVendorManifest$/, 'Cavia vendor in the Entrati Labs'],
      // Events
      [/\/Events\/AmbulasEventVendorManifest$/, 'Ambulas Reborn event vendor'],
      [/\/Events\/DeimosHalloweenVendorManifest$/, 'Naberus event vendor in the Necralisk'],
      [/\/Events\/DuviriMurmurInvasionVendorManifest$/, 'Duviri Murmur Invasion event vendor'],
      [/\/Events\/DuviriMurmurPostEventVendorManifest$/, 'Duviri Murmur post-event vendor'],
      [/\/Events\/EntratiEventVendorManifest$/, 'Entrati event vendor'],
      [/\/Events\/FortunaValentinesVendorManifest$/, "Fortuna Valentine's event vendor"],
      [/\/Events\/JadeShadowsEventClanManifest$/, 'Jade Shadows event Clan vendor'],
      [/\/Events\/JadeShadowsEventVendorManifest$/, 'Jade Shadows event vendor'],
      [/\/Events\/MechSurvivalVendorManifest$/, 'Mech Survival event vendor'],
      [/\/Events\/RadioLegionIntermission\d+VendorManifest$/, 'Nora Nightwave Cred offerings'],
      [/\/Events\/RadioLegionDummyManifest$/, 'Nora Nightwave Cred offerings'],
      [/\/Events\/ScarletSpearManifest$/, 'Scarlet Spear operation vendor'],
      [/\/Events\/ShadowgrapherEventVendorManifest$/, 'Shadowgrapher event vendor'],
      [/\/Events\/WaterFightVendorManifest$/, 'Water Fight event vendor'],
      // Focus schools
      [/\/FocusSchools\/MaduraiVendorManifest$/, 'Madurai Focus vendor'],
      [/\/FocusSchools\/NaramonVendorManifest$/, 'Naramon Focus vendor'],
      [/\/FocusSchools\/UnairuVendorManifest$/, 'Unairu Focus vendor'],
      [/\/FocusSchools\/VazarinVendorManifest$/, 'Vazarin Focus vendor'],
      [/\/FocusSchools\/ZenurikVendorManifest$/, 'Zenurik Focus vendor'],
      // Game modes / Hubs
      // Wiki (Jade): "purchased from Ordis in the Drifter's Camp ... with Vestigial Motes"
      // (Ascension is the Jade Shadows mission, not Conclave).
      [/\/GameModes\/AscensionVendorManifest$/, "Ordis in the Drifter's Camp"],
      [/\/Hubs\/AspirantZorbaVendorManifest$/, 'Aspirant Zorba (any Relay)'],
      [/\/Hubs\/EliteAlertVendorManifest$/, 'Arbitration Honors vendor (Rude Zuud, Void Relay)'],
      [/\/Hubs\/GuildAdvertisementVendorManifest$/, 'Clan recruitment advertisement vendor'],
      [/\/Hubs\/HunhowVendorManifest$/, 'Hunhow vendor'],
      [/\/Hubs\/IronwakeDondaVendorManifest$/, 'Donda in Iron Wake'],
      [/\/Hubs\/IronwakeFlawedModVendorManifest$/, 'Flawed Mod vendor in Iron Wake'],
      [/\/Hubs\/PerrinSequenceWeaponVendorManifest$/, 'Perrin Sequence weapon vendor'],
      [/\/Hubs\/RailjackCrewMemberVendorManifest$/, 'Railjack Crew Member vendor'],
      [/\/Hubs\/RailjackResourcesCorpusVendorManifest$/, 'Railjack Corpus resource vendor'],
      [/\/Hubs\/RailjackResourcesGrineerVendorManifest$/, 'Railjack Grineer resource vendor'],
      [/\/Hubs\/TeshinHardModeVendorManifest$/, 'Teshin (Steel Path)'],
      // Kahl
      [/\/Kahl\/ChipperVendorManifest$/, "Chipper in Kahl's Garrison"],
      // Ostron (Cetus)
      [/\/Ostron\/ConservationRewardsManifest$/, 'Conservation vendors (The Business, Master Teasonai, Son) in Cetus'],
      [/\/Ostron\/FishmongerVendorManifest$/, 'Fisher Hai-Luk in Cetus'],
      [/\/Ostron\/FiveFatesVendorManifest$/, 'Five Fates offerings'],
      [/\/Ostron\/MaskSalesmanManifest$/, 'Mask Salesman in Cetus'],
      [/\/Ostron\/PetVendorManifest$/, 'Incubator Segment vendor (Kubrow/Kavat)'],
      [/\/Ostron\/ProspectorVendorManifest$/, 'Prospector in Cetus'],
      // Solaris (Fortuna)
      [/\/Solaris\/ConservationRewardsManifest$/, 'Conservation vendors in Orb Vallis'],
      [/\/Solaris\/DebtTokenVendorRepossessionsManifest$/, 'Debt-Bond Repossessions vendor in Fortuna'],
      [/\/Solaris\/DebtTokenVendorManifest$/, 'Debt-Bond vendor in Fortuna'],
      [/\/Solaris\/FishmongerVendorManifest$/, 'Fishmonger in Fortuna'],
      [/\/Solaris\/NightcapCosmeticVendorManifest$/, 'Nightcap cosmetic shop in Fortuna'],
      [/\/Solaris\/NightcapVendorManifest$/, 'Nightcap in Fortuna'],
      [/\/Solaris\/ProspectorVendorManifest$/, 'Prospector in Fortuna'],
      [/\/Solaris\/SentientInvasionManifest$/, 'Sentient invasion event vendor'],
      // Tau / 1999 prequel
      [/\/Tau\/Prequel\/RoatheHonoriaVendorManifest$/, 'Roathe Honoria vendor'],
      [/\/Tau\/Prequel\/TriadAntiqueVendorManifest$/, 'Triad Antique vendor'],
      [/\/Tau\/Prequel\/TriadDecorationsVendorManifest$/, 'Triad Decorations vendor'],
      [/\/Tau\/Prequel\/TriadEventVendorManifest$/, 'Triad event vendor'],
      [/\/Tau\/Prequel\/TriadExchangeVendorManifest$/, 'Triad Exchange vendor'],
      [/\/Tau\/Prequel\/TriadPityVendorManifest$/, 'Triad Pity vendor'],
      // The Hex / 1999 Höllvania
      [/\/TheHex\/HexFurnitureVendorManifest$/, "The Hex furniture vendor in Höllvania"],
      [/\/TheHex\/HexScaldranWeaponsVendorManifest$/, "The Hex Scaldra weapons vendor in Höllvania"],
      // Wiki (Coda Sporothrix etc.): "purchased from Eleanor of The Hex in the Höllvania Central Mall".
      [/\/TheHex\/InfestedLichWeaponVendorManifest$/, 'Eleanor (The Hex) in the Höllvania Central Mall'],
      [/\/TheHex\/Nova1999ConquestShopManifest$/, '1999 Conquest shop'],
      [/\/TheHex\/Temple1999VendorManifest$/, "Temple vendor in Höllvania"],
      // Zariman
      [/\/Zariman\/ArchimedeanVendorManifest$/, 'Archimedean Yonta in the Zariman'],
      [/\/Zariman\/ArchimedeanVoidEclipseManifest$/, 'Archimedean Void Eclipse vendor'],
      [/\/Zariman\/ZarimanCommisionsManifestArchimedean$/, 'Zariman Archimedean Commissions vendor'],
      [/\/Zariman\/ZarimanWeaponsmithIncarnonShopManifest$/, "Cavalero's Incarnon Weaponsmith shop in the Zariman"],
    ];
    for (const [pattern, label] of rules) {
      if (pattern.test(manifestName)) return label;
    }
    return null;
  };
  const priceText = (item) => {
    const prices = (item?.itemPrices || []).map((price) => {
      const currency = display(price.ItemType) || price.ItemType;
      return `${price.ItemCount}x ${currency}`;
    });
    if (item?.credits > 0) prices.unshift(`${Number(item.credits).toLocaleString('en-US')} Credits`);
    if (item?.focusXpCost?.cost) prices.push(`${item.focusXpCost.cost.toLocaleString()} Focus XP`);
    if (item?.numRandomItemPrices) prices.push('a vendor-selected resource cost');
    return prices.length ? ` Price listed in the export: ${prices.join(' and ')}.` : '';
  };
  // TASK-148: the same prices as priceText, as an inline "for <amount>" clause
  // so a wiki-sourced "Sold by <name>." line can carry the game's own price
  // (e.g. "Sold by Smokefinger at Rank 0+ for 2,500 standing.").
  const priceClause = (item) => {
    const prices = [];
    if (item?.credits > 0) prices.push(`${Number(item.credits).toLocaleString('en-US')} Credits`);
    for (const price of item?.itemPrices || []) {
      const currency = display(price.ItemType) || price.ItemType;
      prices.push(`${Number(price.ItemCount).toLocaleString('en-US')} ${currency}`);
    }
    if (item?.platinum > 0) prices.push(`${Number(item.platinum).toLocaleString('en-US')} Platinum`);
    return prices.length ? ` for ${prices.join(' and ')}` : '';
  };
  const formatFixedVendorPrice = (item) => {
    if (item?.numRandomItemPrices) return '';
    const prices = [];
    if (item?.credits > 0) prices.push(`${Number(item.credits).toLocaleString('en-US')} Credits`);
    for (const price of item?.itemPrices || []) {
      const currency = display(price.ItemType) || price.ItemType;
      prices.push(`${Number(price.ItemCount).toLocaleString('en-US')}x ${currency}`);
    }
    if (item?.focusXpCost?.cost) prices.push(`${Number(item.focusXpCost.cost).toLocaleString('en-US')} Focus XP`);
    if (typeof item?.platinum === 'number' && item.platinum > 0) {
      prices.push(`${Number(item.platinum).toLocaleString('en-US')} Platinum`);
    } else if (item?.platinum && typeof item.platinum === 'object' && (item.platinum.minValue > 0 || item.platinum.maxValue > 0)) {
      const minVal = Number(item.platinum.minValue || 0).toLocaleString('en-US');
      const maxVal = Number(item.platinum.maxValue || 0).toLocaleString('en-US');
      prices.push(minVal === maxVal ? `${minVal} Platinum` : `${minVal}-${maxVal} Platinum`);
    }
    if (!prices.length) return '';
    const joined = prices.join(' and ');
    if (joined.length <= 120) return joined;
    const kept = [];
    for (const part of prices) {
      const next = kept.length ? `${kept.join(' and ')} and ${part}` : part;
      if (kept.length >= 1 && next.length > 95) break;
      kept.push(part);
    }
    const remaining = prices.length - kept.length;
    return remaining > 0 ? `${kept.join(' and ')} and ${remaining} more` : kept.join(' and ');
  };
  const addVendorRoute = (key, route) => {
    const routes = index.get(key) || [];
    if (!routes.some((candidate) => candidate.text === route.text)) routes.push(route);
    index.set(key, routes);
  };
  // A vendor offer can be a bundle (e.g. Teshin's Cave sells a Duviri weapon
  // bundle holding the Drifter weapon and the Warframe weapon's blueprint).
  // ExportBundles lists what each bundle contains, so each component also gets
  // the vendor route; keyed on the bundle path alone, no item ever matched it.
  const bundlesByPath = new Map(
    Object.entries(exportData?.ExportBundles || {}).map(([path, bundle]) => [canonicalPath(path), bundle]),
  );
  for (const [manifestName, vendor] of Object.entries(vendors)) {
    const label = vendorLabel(manifestName);
    // An unidentified vendor manifest is worse than no route at all: "Listed
    // by an in-game vendor" told the player nothing and blocked the resolver
    // from ever reaching a real wiki/recipe answer further down. Skip it so
    // this item falls through to a source that can actually name the vendor.
    if (!label) continue;
    for (const item of vendor?.items || []) {
      const key = canonicalPath(item?.storeItem);
      if (!key) continue;
      addVendorRoute(key, {
        text: `Listed by ${label}.${priceText(item)}`,
        placeLabel: label,
        priceClause: priceClause(item),
        fixedPrice: formatFixedVendorPrice(item),
        source: `DE export vendor manifest ${manifestName}`,
        ...(item?.credits > 0 && /\/IronwakeFlawedModVendorManifest$/.test(manifestName) ? { flawedCredits: Number(item.credits) } : {}),
      });
      const bundle = bundlesByPath.get(key);
      if (!bundle) continue;
      const bundleName = display(bundle.name);
      for (const component of bundle.components || []) {
        const componentKey = canonicalPath(component?.typeName);
        if (!componentKey || componentKey === key) continue;
        addVendorRoute(componentKey, {
          text: `Listed by ${label}${bundleName ? ` (part of the ${bundleName} bundle)` : ''}.${priceText(item)}`,
          priceClause: priceClause(item),
          source: `DE export vendor manifest ${manifestName} (ExportBundles contents)`,
          // Weaker than a direct offer: used to add to an answer, or as a
          // last resort, never ahead of the other sources (see getAcquisitionInfoRaw).
          viaBundle: true,
        });
      }
    }
  }
  return index;
}

export function buildWikiTennoGenIndex(data) {
  const index = buildDisplayNameIndex(data, (entry) => entry && typeof entry === 'object' ? entry : null);
  // The wiki module commonly stores one TennoGen record for the purchasable
  // skin while DE exports the matching helmet as a separate cosmetic item.
  // Alias only the exact paired "Skin" -> "Helmet" form; do not fuzzy-match
  // arbitrary cosmetic names.
  for (const [name, value] of [...index.entries()]) {
    if (name.endsWith(' skin')) {
      const helmet = `${name.slice(0, -5)} helmet`;
      if (!index.has(helmet)) index.set(helmet, value);
    }
  }
  return index;
}

export function buildWikiBaroIndex(data) {
  return buildDisplayNameIndex(data, (entry) => (entry && typeof entry === 'object' ? entry : true));
}

export function buildWikiBlueprintIndex(data) {
  return buildDisplayNameIndex(data, (entry) => entry && typeof entry === 'object' ? entry : null);
}

export function buildWikiResearchIndex(data) {
  return buildDisplayNameIndex(data, (entry) => entry && typeof entry === 'object' ? entry : null);
}

export function buildWikiResourceIndex(data) {
  return buildDisplayNameIndex(data, (entry) => entry && typeof entry === 'object' ? entry : null);
}

const HAND_ROUTED_WEAPON_PARTS = new Set([
  '/Lotus/Types/Recipes/Weapons/WeaponParts/OrionScytheBlade',
  '/Lotus/Types/Recipes/Weapons/WeaponParts/NaginataHandle',
]);

// The Inventory screen opens these Part cards with the part BLUEPRINT path
// (real_unique_name, see the parts bucket in inventoryParser.js) and the
// component display name ("Wrath Blade", "Amanata Handle"). Every rule that
// routes these two records must recognise the blueprint form of their paths
// too, so the same identity check is shared here (isResourceItem) and by the
// two drawer branches below that must not throw away evidence for them.
const isHandRoutedWeaponPartPath = (uniqueName) =>
  HAND_ROUTED_WEAPON_PARTS.has(String(canonicalPath(uniqueName) || '').replace(/Blueprint$/, ''));

function isResourceItem(uniqueName, displayName, wikiResourceIndex, exportComponentIndex) {
  if (isHandRoutedWeaponPartPath(uniqueName)) return false;
  const key = normalizeDisplayName(displayName);
  if (bundledWikiResourceSourcesIndex.has(key) || wikiResourceIndex?.has(key) || bundledWikiResourceIndex.has(key)) return true;
  // These two built parts are listed by DE as components but have hand-written routes; other parts (Cinta Grip) keep the resource view.
  if (exportComponentIndex?.resourceCatalog?.has(canonicalPath(uniqueName))) return true;
  return /^\/Lotus\/Types\/(?:Items\/(?:MiscItems|Research|Gems|Fish|Resources)|Gameplay\/.*\/Resources|Game\/.*\/Resources)\//i.test(canonicalPath(uniqueName) || '');
}

// A bounty's stage can change its chance, so chance alone cannot identify it.
// Require the place, level range and rotation; ordinary missions keep their old matcher.
function wikiBountyMatchesDeRow(wikiDrop, deRow) {
  const location = String(deRow.location || '');
  const de = location.match(/(?:^|\/)([^/]+?) \(Level\s*(\d+)\s*-\s*(\d+)\s+(.+?) Bounty\)/i);
  const wikiSource = String(wikiDrop.source || '');
  const wiki = wikiSource.match(/\b(?:Lvl|Level)\s*(\d+)\s*-\s*(\d+)/i);
  if (!de || !wiki || !/Bounty/i.test(wikiDrop.missionType || wikiSource)) return false;
  const rotation = deRow.rotation || location.match(/,\s*Rotation\s*([A-D])\b/i)?.[1];
  if (!rotation || rotation !== wikiDrop.rotationOrTable || de[2] !== wiki[1] || de[3] !== wiki[2]) return false;
  // A shared landscape does not make an Isolation Vault or event bounty the normal bounty.
  for (const kind of ['Arcana', 'Isolation', 'Ghoul', 'Profit-Taker']) {
    if (new RegExp(kind, 'i').test(wikiSource) !== new RegExp(kind, 'i').test(location)) return false;
  }
  const places = (wikiDrop.nodes || []).flatMap(node => String(node).split(',')[0].split('/'));
  places.push(String(wikiDrop.missionType || '').replace(/ Bounty$/i, ''));
  return places.some(place => [de[1], de[4]].some(name => normalizeDisplayName(place) === normalizeDisplayName(name)));
}

function wikiDropMatchesDeRow(wikiDrop, deRow) {
  if (/\(Level\s*\d+\s*-\s*\d+ .* Bounty\)/i.test(deRow.location || '')) return wikiBountyMatchesDeRow(wikiDrop, deRow);
  const wikiNodes = (wikiDrop.nodes || []).map((node) => normalizeDisplayName(String(node).split(',')[0])).filter(Boolean);
  const deLocation = normalizeDisplayName(deRow.location || '');
  const sameChance = wikiDrop.chance == null || deRow.chance == null || Math.abs(wikiDrop.chance - deRow.chance) < 0.000001;
  const deLocationName = deLocation.replace(/^.*\//, '').replace(/, rotation [a-d]$/i, '').trim();
  const sameNamedSource = wikiDrop.source && deLocationName === normalizeDisplayName(wikiDrop.source);
  const sameNode = wikiNodes.some((node) => deLocation.includes(node));
  return sameChance && (sameNamedSource || sameNode);
}

// TASK-59-PARTS: DE's ExportVendors data lists these two part blueprints
// under a real vendor manifest (/Hubs/HunhowVendorManifest for the Wrath
// Blade blueprint, /Ostron/FiveFatesVendorManifest for the Amanata Handle
// blueprint), so exportVendorIndex always holds a concrete purchase row for
// them. The drawer normally reaches that index only through the very late
// ExportVendors fallback - which a live DE reward table outranks - or the
// routeTarget block - which the part blueprints never satisfy (their lookup
// key has no recipe whose result builds a finished item, so routeRecipe is
// null and routeTarget is false). Collect those vendor rows once so both
// surviving branches can keep the purchase next to the reward rows.
function handRoutedPartVendorRows(dropIndexKey, exportVendorIndex) {
  if (!isHandRoutedWeaponPartPath(dropIndexKey)) return [];
  return (exportVendorIndex?.get(canonicalPath(dropIndexKey)) || [])
    .filter((route) => !route.viaBundle && !/\/RadioLegion|\/Events\//.test(route.source || ''))
    .map((route) => ({ type: 'non-drop', ...route }));
}

function directVendorRowsForDrop(dropIndexKey, recipe, exportVendorIndex) {
  const seen = new Set();
  const rows = [];
  for (const key of new Set([canonicalPath(dropIndexKey), canonicalPath(recipe?.blueprintUniqueName)])) {
    if (!key) continue;
    for (const route of exportVendorIndex?.get(key) || []) {
      if (route.viaBundle || /\/RadioLegion|\/Events\//.test(route.source || '')) continue;
      if (seen.has(route.text)) continue;
      seen.add(route.text);
      rows.push({ type: 'non-drop', ...route });
    }
  }
  return rows;
}

// A wiki node can carry a requirement after a semicolon ("Orb Vallis/Fortuna,
// Venus; talk to Eudico"). Left bare, splitAcquisitionRouteText cut the row at
// that semicolon and the fragment ("Talk to Eudico") kept the whole row's
// chance. Parentheses keep the note on the node it belongs to.
const nodeWithRequirement = (node) => {
  const at = String(node).indexOf(';');
  return at < 0 ? String(node) : `${String(node).slice(0, at).trim()} (${String(node).slice(at + 1).trim()})`;
};

export function formatWikiResourceDrop(wikiDrop) {
  const nodes = (wikiDrop.nodes || []).length ? ` — ${(wikiDrop.nodes || []).map(nodeWithRequirement).join('; ')}` : '';
  const rotation = wikiDrop.rotationOrTable ? `, ${wikiDrop.rotationOrTable}` : '';
  const quantity = wikiDrop.quantity != null ? `, ${wikiDrop.quantity}x` : '';
  return `${wikiDrop.source || wikiDrop.missionType}${rotation}${quantity}${nodes}`;
}

function normalizeResourceMissionRow(row) {
  const normalized = { ...row }
  const location = String(normalized.location || normalized.nodeName || '')
  const match = location.match(/^([^/]+)\/(.+?)(?:,\s*Rotation\s*([A-D]))?$/i)
  if (match) {
    normalized.region = normalized.region || match[1]
    normalized.nodeName = match[2]
    normalized.node = normalized.node || match[2]
    normalized.rotation = normalized.rotation || match[3] || null
  }
  return normalized
}

// TASK-90: four Deepmines mushroom resources carry a mushroom-effects table pasted after their real
// acquisition text in the bundled wiki scrape; everything from its first line onward is not acquisition text.
export function stripDeepminesEffectsTable(text) {
  const value = String(text || '');
  const cut = value.indexOf('Deepmines Caves (Stage 1 zone in all bounties)');
  return cut > 0 ? value.slice(0, cut).trim() : value;
}

// TASK-122: a wiki page can hold both a bare sentence ("Awarded from Deepmines Bounties.") and detailed drop
// rows for the same source. Hide only bare from/by source assertions matched by the detailed rows,
// including a subject naming this item (plural folded: Bounties = Bounty). Any digit, rank, price,
// requirement or "only" keeps the sentence.
function foldResourceSourceName(value) {
  return String(value || '').trim().toLowerCase().replace(/^\*\s*/, '').replace(/\.$/, '')
    .replace(/\b([a-z]+)ies\b/g, '$1y').replace(/\b([a-z]*[^su])s\b/g, '$1');
}

function removeRepeatedResourceSentences(text, wikiDrops, itemName = '') {
  if (!wikiDrops.length) return text;
  const names = new Set(wikiDrops.flatMap((drop) => [drop.missionType, drop.resourceSource,
    // 'source' on app rows is the evidence publisher, not a mission name.
    ...(!drop.type ? [drop.source] : []), drop.nodeName, drop.objectiveName,
    drop.location, drop.text]).filter(Boolean).map(foldResourceSourceName));
  const hasSource = (place) => {
    const name = foldResourceSourceName(place);
    if (names.has(name)) return true;
    // A bare bounty summary states no tier, stage, rotation or quantity.
    if (name === 'bounty') return [...names].some((value) => /\bbounty\b/.test(value));
    return false;
  };
  return String(text || '').split(/(?<=\.)(?<!\bVol\.)\s+/).filter((sentence) => {
    if (/\d|\b(?:rank|requiring|only|never|previously|standing|price)\b/i.test(sentence)) return true;
    let value = sentence.trim().replace(/^\*\s*/, '');
    // Only strip a subject naming this item, never an arbitrary vendor or condition.
    const subject = value.match(/^(.+?) (?:is|are) (?:also )?rewarded (?:by|from) (.+?)\.?$/i);
    if (subject && (subject[1].toLowerCase() === 'it'
      || foldResourceSourceName(subject[1]) === foldResourceSourceName(itemName))) {
      return !hasSource(subject[2]);
    }
    const match = value.match(/^(?:can be |it (?:is |can be )?(?:also )?)?(?:awarded|rewarded|dropped|drops|found|obtained|earned|given|granted|acquired|available|received|reward) (?:from|by) (.+?)\.?\s*$/i);
    if (!match) return true;
    return !hasSource(match[1]) && !hasSource(match[1].replace(/ missions?$/i, ''));
  }).join(' ');
}

function buildResourceSources(displayName, wikiResource, deSources, supplementalSources = []) {
  const sources = [];
  const wikiDrops = Array.isArray(wikiResource?.drops) ? wikiResource.drops : [];
  if (wikiResource?.foundText) {
    const text = removeRepeatedResourceSentences(stripDeepminesEffectsTable(wikiResource.foundText), wikiDrops);
    if (text) sources.push({ type: 'non-drop', text, source: `Warframe Wiki (${wikiResource.url})`, resourceWiki: true });
  }

  const deRows = Array.isArray(deSources) ? deSources.map((source) => normalizeResourceMissionRow({ ...source })) : [];
  const bountyPartners = new Map(wikiDrops.map(drop => [drop, deRows.filter(row => wikiBountyMatchesDeRow(drop, row))]));
  const bountyReplacements = new Map();
  for (const [drop, partners] of bountyPartners) {
    if (!partners.length) continue;
    const sameQuantity = partners.filter(row => drop.quantity == null || Number(String(row.dropType || '').match(/^(\d+)X\s/i)?.[1] || 1) === drop.quantity);
    if (!sameQuantity.length) continue;
    const exact = sameQuantity.filter(row => drop.chance != null && row.chance != null && Math.abs(drop.chance - row.chance) < 0.000001);
    // TASK-166: the game's rows carry no stage, only a chance; a stage changes the chance. When the wiki gives a chance
    // and the game's rows all have different chances, no row is proven to be this stage, so show no rarity word.
    if (!exact.length && drop.chance != null && sameQuantity.some(row => row.chance != null)) continue;
    const candidates = exact.length ? exact : sameQuantity;
    // Do not assign a stage a guessed rarity when the game tables disagree.
    if (new Set(candidates.map(row => row.rarity).filter(Boolean)).size > 1) continue;
    const rarity = candidates.find(row => row.rarity)?.rarity;
    bountyReplacements.set(drop, sameQuantity.filter(row => !row.rarity || row.rarity === rarity));
  }
  const replacedBounties = new Set([...bountyReplacements.values()].flat());
  for (const deRow of deRows) {
    deRow.type = 'mission';
    deRow.nodeName = deRow.nodeName || deRow.location;
    deRow.source = deRow.source || 'warframe-items';
    if (/\(Level\s*\d+\s*-\s*\d+ .* Bounty\)/i.test(deRow.location || '')) continue;
    const wikiDrop = wikiDrops.find((candidate) => wikiDropMatchesDeRow(candidate, deRow));
    if (!wikiDrop) continue;
    deRow.nodes = wikiDrop.nodes || [];
    deRow.missionType = wikiDrop.missionType || deRow.missionType;
    deRow.rotationOrTable = wikiDrop.rotationOrTable || deRow.rotationOrTable;
    deRow.resourceSource = wikiDrop.source || deRow.resourceSource;
  }
  sources.push(...normalizeRelicSources(deRows.filter(row => !replacedBounties.has(row))));

  const unmatchedWikiDrops = wikiDrops.filter((wikiDrop) => bountyPartners.get(wikiDrop).length || !deRows.some((deRow) => wikiDropMatchesDeRow(wikiDrop, deRow)));
  for (const wikiDrop of unmatchedWikiDrops) {
    const partners = bountyReplacements.get(wikiDrop) || [];
    const rarity = partners.find(row => row.rarity)?.rarity;
    sources.push({
      type: 'non-drop',
      text: formatWikiResourceDrop(wikiDrop) + (rarity ? ` — ${rarity}` : ''),
      chance: wikiDrop.chance ?? partners.find(row => row.chance != null)?.chance,
      ...(partners.length ? {
        rarity,
        rotation: wikiDrop.rotationOrTable,
        rotationOrTable: wikiDrop.rotationOrTable,
        // Preserve each original figure when a wiki stage has a different chance.
        bountyDropEvidence: partners.map(row => ({ ...row })),
      } : {}),
      quantity: wikiDrop.quantity,
      nodes: wikiDrop.nodes || [],
      missionType: wikiDrop.missionType,
      resourceSource: wikiDrop.source,
      source: `Warframe Wiki (${wikiResource.url})`,
      resourceWiki: true,
    });
  }
  for (const section of wikiResource?.otherSections || []) {
    const text = removeRepeatedResourceSentences(stripDeepminesEffectsTable(section.text), wikiDrops);
    if (!text) continue;
    sources.push({
      type: 'non-drop',
      text,
      section: section.heading,
      source: `Warframe Wiki (${wikiResource.url})`,
      resourceWiki: true,
    });
  }
  for (const supplemental of supplementalSources) {
    if (!sources.some((source) => source.text === supplemental.text && source.source === supplemental.source)) sources.push(supplemental);
  }
  return sources;
}

function legacyResourceText(location) {
  // Legacy location strings can still carry raw wiki markup ({{BuildRequire
  // ...}} templates, '''bold''', "es:" language prefixes, Category: tags) when
  // no structured wiki-resource-sources.json entry exists for the item - e.g.
  // "splat". Strip it here so it never reaches the drawer.
  const text = String(location || '')
    .replace(/\{\{[^{}]*\}\}/g, ' ')
    .replace(/\[\[[^\]]*\|([^\]]*)\]\]/g, '$1')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/''+/g, '')
    .replace(/(?:^|\s)[a-z]{2,3}:(?=[A-Z])/g, ' ')
    .replace(/\bCategory:[^\s,;]*/g, ' ')
    .replace(/__[A-Z]+__/g, ' ')
    .replace(/\b(The Passionate Void Offering could be purchased for)\s+(from the Market)/i, '$1 100,000 $2')
    .replace(/\b(The Faithful Void Offering could be purchased for)\s+(from the Market)/i, '$1 10,000 $2')
    .replace(/\b(The Humble Void Offering could be purchased for)\s+(from the Market)/i, '$1 1,000 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.]+$/, '')
  if (/^(?:available|awarded|possible reward|rewarded|purchased|sold|obtained|acquired|can be|to [a-z]+ (?:a|an|the)\b)/i.test(text)
      || /^The\s+[\s\S]+\b(?:could be|can be)\b/i.test(text)) {
    return `${text}.`
  }
  return `Found at ${text}.`
}

function getBundledResourceDrops(uniqueName) {
  const item = bundledWarframeAcquisitionIndex.get(canonicalPath(uniqueName));
  if (!Array.isArray(item?.drops)) return null;
  return item.drops.map((drop) => ({
    type: 'drop',
    location: drop.location,
    dropType: drop.type,
    rarity: drop.rarity,
    chance: drop.chance,
  }));
}

export function buildWikiPageAcquisitionIndex(data) {
  return buildDisplayNameIndex(data, (entry) => entry && typeof entry === 'object' ? entry : null);
}

export function buildWikiAcquisitionStatusIndex(data) {
  const index = new Map();
  if (!data || typeof data !== 'object') return index;
  for (const [uniqueName, entry] of Object.entries(data)) {
    const key = canonicalPath(uniqueName);
    if (key && entry && typeof entry === 'object') index.set(key, entry);
  }
  return index;
}

export function buildRelicStateIndex(exportData) {
  const index = new Map();
  for (const [uniqueName, relic] of Object.entries(exportData?.ExportRelics || {})) {
    if (!relic || typeof relic !== 'object') continue;
    const normalized = normalizeRelicEntry(relic, uniqueName);
    const relicKey = normalized.era && normalized.category ? `${normalized.era} ${normalized.category}` : null;
    const state = { relic, relicKey };
    index.set(canonicalPath(uniqueName), state);
    if (relicKey) index.set(`relic:${relicKey.toLowerCase()}`, state);
  }
  return index;
}

function isConfirmedVaultedRelic(state) {
  return getRelicVaultedStatus(state?.relic, state?.relicKey) === true;
}

// TASK-172: a vaulted relic can still be actively sold - Varzia (Prime Resurgence)
// sells vaulted relics for Aya. The wiki vendor list keys those offers as
// "<era> <code> Relic" while the relic's display name is only "<era> <code>",
// so the plain vendor lookup misses them.
function relicSellerSources(displayName, wikiVendorIndex) {
  const lower = displayName ? normalizeDisplayName(displayName) : '';
  if (!lower || !wikiVendorIndex?.size) return [];
  const vendors = wikiVendorIndex.get(`${lower} relic`) || wikiVendorIndex.get(lower);
  return Array.isArray(vendors) && vendors.length
    ? [{ type: 'non-drop', text: `Sold by ${vendors.join(' and ')}.`, source: 'Warframe Wiki' }]
    : [];
}

function vaultedAcquisitionInfo(recipe, dropIndexKey, displayName, sources = []) {
  return {
    sources,
    recipe: recipe || null,
    wikiLink: getWikiLink(dropIndexKey, displayName),
    vaulted: true,
  };
}

function formatWikiBlueprint(entry) {
  const details = ['Blueprint listed by the Warframe Wiki.'];
  if (entry?.blueprintCost > 0) details.push(`Blueprint: ${Number(entry.blueprintCost).toLocaleString()} Credits.`);
  if (entry?.buildCost > 0) details.push(`Build cost: ${Number(entry.buildCost).toLocaleString()} Credits.`);
  const buildTime = formatBuildTime(entry?.buildTime);
  if (buildTime) details.push(`Build time: ${buildTime}.`);
  if (entry?.rushCost > 0) details.push(`Rush: ${entry.rushCost} Platinum.`);
  const parts = (entry?.parts || []).map((part) => `${part.count}x ${part.name}`).join(', ');
  if (parts) details.push(`Components: ${parts}.`);
  return details.join(' ');
}

function formatWikiResearch(entry) {
  const details = [`Research the blueprint in ${entry?.lab || 'a Clan Dojo lab'}, then build it in the Foundry.`];
  if (entry?.credits > 0) details.push(`Research cost: ${Number(entry.credits).toLocaleString()} Credits.`);
  const time = formatBuildTime(entry?.time);
  if (time) details.push(`Research time: ${time}.`);
  const resources = (entry?.resources || []).map((resource) => `${resource.count}x ${resource.name}`).join(', ');
  if (resources) details.push(`Research resources: ${resources}.`);
  if (entry?.prereq) details.push(`Prerequisite research: ${entry.prereq}.`);
  return details.join(' ');
}

/**
 * Supplemental browse.wf Glyph data is keyed by DE uniqueName and contains
 * human-maintained promo codes, creator links, and acquisition notes.
 */
export function buildGlyphSupplementIndex(data) {
  const index = new Map();
  if (!data || typeof data !== 'object') return index;
  for (const [uniqueName, entry] of Object.entries(data)) {
    const key = canonicalPath(uniqueName);
    if (key && entry && typeof entry === 'object') index.set(key, entry);
  }
  return index;
}

// ExportCustoms records the relationship between a market/Prime/TennoGen
// parent customization and its separately rendered child objects (helmets,
// armor pieces, operator counterparts, etc.) in `additionalItems`. Keep this
// relationship keyed by exact DE uniqueName so a child can inherit only its
// own parent's already-resolved acquisition route.
export function buildExportComponentIndex(exportData) {
  const index = new Map();
  const dict = exportData?.dict || exportData?.['dict.en'] || {};
  const resourceCatalog = new Set();
  const excludedProducts = new Set(['ShipDecorations', 'Glyphs', 'Emotes', 'Flavour', 'ShipFeatures']);
  const primePart = /Prime.*?(Barrel|Receiver|Stock|Blade|Handle|Link|Gauntlet|Head|Helmet|Disc|Grip|Boot|Chain|String|UpperLimb|LowerLimb|Carapace|Cerebrum|Systems|Chassis|Neuroptics|Guard|Hilt|Ornament|Stars|Holster|Pouch|Band|Blueprint)(Component)?$/i;
  for (const [uniqueName, entry] of Object.entries(exportData?.ExportResources || {})) {
    if (!entry || excludedProducts.has(entry.productCategory)) continue;
    if (/\/ShipDecos\/|\/Glyphs\/|\/GlyphBoxes\/|\/Emotes\/|VoidProjection|\/SongItem|\/PhotoboothTile|\/ShipFeatureItems\/|\/NavigationFeatureItem\//i.test(`${entry.parentName || ''}${uniqueName}`)) continue;
    if (primePart.test(uniqueName.split('/').pop() || '')) continue;
    resourceCatalog.add(canonicalPath(uniqueName));
  }
  const cleanName = (value) => cleanResolvedName(value ? (dict[value] || dict[`/${value}`] || value) : '');
  for (const tableName of ['ExportCustoms', 'ExportGear', 'ExportResources', 'ExportUpgrades']) {
    for (const [parentUniqueName, entry] of Object.entries(exportData?.[tableName] || {})) {
      if (!Array.isArray(entry?.additionalItems)) continue;
      const parent = canonicalPath(parentUniqueName);
      const parentDisplayName = cleanName(entry.name);
      if (!parent || !parentDisplayName) continue;
      for (const childUniqueName of entry.additionalItems) {
        const child = canonicalPath(childUniqueName);
        // A child can be shared by multiple Gemini skins. Do not select an
        // arbitrary parent in that case; ambiguity is not acquisition proof.
        if (child && !index.has(child)) index.set(child, { parentUniqueName: parent, parentDisplayName });
        else if (child) index.set(child, null);
      }
    }
  }
  for (const [key, value] of index) if (!value) index.delete(key);
  index.resourceCatalog = resourceCatalog;
  return index;
}

// MonitoringContext.jsx and MirroredMonitoringProvider.jsx each built these
// same 18 indexes independently (one `useMemo` per index, same builder, same
// exportData field), which is exactly the "loader parity" drift risk: any
// runtime consumer that skips one - the item-completeness harness did,
// passing 17 hardcoded nulls into getAcquisitionInfo instead - never
// exercises the real acquisition logic. Both providers and any headless
// consumer (the completeness harness) should call this instead of
// duplicating the useMemo list.
export function buildAllAcquisitionIndexes(exportData) {
  for (const key of Object.keys(acquisitionNormalizerStats)) acquisitionNormalizerStats[key] = 0;
  droppedAcquisitionOpeningCounts.clear();
  activeVerifiedRoutesIndex = buildVerifiedRoutesIndex(exportData);
  arcanePeritaNodes = ['SolNode250', 'SolNode251', 'SolNode252'].map((key) => {
    const region = exportData?.ExportRegions?.[key];
    return region && (exportData.dict?.[region.missionName] || region.missionName) === 'The Perita Rebellion'
      ? (exportData.dict?.[region.name] || region.name) : null;
  }).filter(Boolean);
  const textAudit = getAcquisitionTextAuditCounts();
  const relicRarityIndex = buildRelicRarityIndex(exportData);
  const acquisitionAudit = {
    ...textAudit,
    ...acquisitionNormalizerStats,
    relicRowsWithoutDeTier: countRelicRowsWithoutDeTier(exportData, relicRarityIndex),
  };
  // The real frontend has the Tauri logging transport; headless real-data
  // tests intentionally run without that transport.
  if (typeof window !== 'undefined') debug('state.parse.acquisition_audit', acquisitionAudit, { phase: 'complete', source: 'frontend' });
  return {
    verifiedRoutesIndex: activeVerifiedRoutesIndex,
    recipeResultIndex: buildRecipeResultIndex(exportData),
    exaltedWeaponIndex: buildExaltedWeaponIndex(exportData),
    marketIndex: buildMarketIndex(exportData),
    alwaysAvailableIndex: buildAlwaysAvailableIndex(exportData),
    bundleIndex: buildBundleIndex(exportData),
    syndicateIndex: buildSyndicateIndex(exportData),
    wikiSigilIndex: buildWikiSigilIndex(exportData?.WikiSigilAcquisition),
    wikiVendorIndex: buildWikiVendorIndex(exportData?.WikiVendorAcquisition),
    wikiTennoGenIndex: buildWikiTennoGenIndex(exportData?.WikiTennoGenAcquisition),
    wikiBaroIndex: buildWikiBaroIndex(exportData?.WikiBaroAcquisition),
    wikiBlueprintIndex: buildWikiBlueprintIndex(exportData?.WikiBlueprintAcquisition),
    wikiResearchIndex: buildWikiResearchIndex(exportData?.WikiResearchAcquisition),
    wikiResourceIndex: buildWikiResourceIndex(exportData?.WikiResourceAcquisition),
    wikiPageAcquisitionIndex: buildWikiPageAcquisitionIndex(exportData?.WikiPageAcquisition),
    wikiAcquisitionStatusIndex: buildWikiAcquisitionStatusIndex(exportData?.WikiAcquisitionStatus),
    relicStateIndex: buildRelicStateIndex(exportData),
    exportVendorIndex: buildExportVendorIndex(exportData),
    glyphSupplementIndex: buildGlyphSupplementIndex(exportData?.BrowseWfGlyphs),
    exportComponentIndex: buildExportComponentIndex(exportData),
  };
}

const FLAWED_MOD_PATH = /^\/Lotus\/Upgrades\/Mods\/(?:[^/]+\/)*Beginner\//;
const FLAWED_AMMO_DRUM = '/Lotus/Upgrades/Mods/Rifle/Beginner/WeaponAmmoMaxModBeginner';

const BARO_PRICE_ALIASES = new Map([
  ['corrupted bombard specter', '5 x corrupted bombard specter'],
  ['/lotus/types/restoratives/consumable/corruptedbombardball', '5 x corrupted bombard specter'],
  ['corrupted heavy gunner specter', '5 x corrupted heavy gunner specter'],
]);

function getBaroPriceEntry(displayName, dropIndexKey, wikiBaroIndex) {
  const lower = normalizeDisplayName(displayName);
  const noRelicTier = lower.replace(/\s+(?:intact|exceptional|flawless|radiant)$/i, '').trim();
  const candidates = [
    lower,
    noRelicTier,
    noRelicTier ? `${noRelicTier} relic` : '',
    BARO_PRICE_ALIASES.get(lower) || '',
    canonicalPath(dropIndexKey) === '/Lotus/Types/Restoratives/Consumable/CorruptedBombardBall' ? '5 x corrupted bombard specter' : '',
  ].filter(Boolean);
  for (const key of candidates) {
    for (const index of [wikiBaroIndex, bundledWikiBaroIndex]) {
      const entry = index?.get(key);
      if (entry && typeof entry === 'object' && Number.isFinite(entry.credits) && Number.isFinite(entry.ducats)) {
        return { credits: entry.credits, ducats: entry.ducats };
      }
    }
  }
  return null;
}

function formatBaroPriceClause(price) {
  const credits = `${Number(price.credits).toLocaleString('en-US')} ${price.credits === 1 ? 'Credit' : 'Credits'}`;
  return price.ducats === 0 ? `for ${credits}` : `for ${credits} and ${Number(price.ducats).toLocaleString('en-US')} Ducats`;
}

function isBaroSaleMissingPrice(text) {
  if (typeof text !== 'string') return false;
  if (!/Baro|Void Trader/i.test(text)) return false;
  if (!/\b(?:sold|purchase|purchased|buy|bought|obtain|offer)/i.test(text)) return false;
  if (/not a Baro/i.test(text) || /void surplus/i.test(text)) return false;
  return !(/[\d,]+\s*(?:Orokin\s+)?Ducats/i.test(text) && /[\d,]+\s*Credits/i.test(text));
}

function enrichBaroSaleSourcePrice(source, displayName, dropIndexKey, wikiBaroIndex) {
  if (!source || typeof source !== 'object') return source;
  if (Array.isArray(source.sources)) {
    return {
      ...source,
      sources: source.sources.map((child) => enrichBaroSaleSourcePrice(child, displayName, dropIndexKey, wikiBaroIndex)),
    };
  }
  const price = getBaroPriceEntry(displayName, dropIndexKey, wikiBaroIndex);
  if (!price) return source;
  if (!isBaroSaleMissingPrice(source.text) || (price.ducats === 0 && /\bfor\s+[\d,]+\s+Credits?\b/i.test(source.text))) return source;
  const clause = formatBaroPriceClause(price);
  const trimmed = source.text.trim();
  const text = trimmed.endsWith('.')
    ? `${trimmed.slice(0, -1)} ${clause}.`
    : `${trimmed} ${clause}.`;
  return { ...source, text };
}

function getBaroPricedAcquisitionText(displayName, dropIndexKey, wikiBaroIndex) {
  const lower = normalizeDisplayName(displayName);
  const entry = WARFRAME_ACQUISITIONS[lower]
    || (lower === 'prisma shade' ? WARFRAME_ACQUISITIONS['shade/prisma'] : null);
  const candidates = [
    entry?.general,
    bundledWikiVerifiedAllAcquisitions[lower],
    lower === 'prisma shade' ? bundledWikiVerifiedAllAcquisitions['shade/prisma'] : null,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !/Baro Ki'Teer/i.test(raw)) continue;
    if (!/[\d,]+\s+Credits/i.test(raw) || !/[\d,]+\s+Ducats/i.test(raw)) continue;
    const cleaned = toCurrentSourceSentences(raw).join(' ').trim();
    if (/[\d,]+\s+Credits/i.test(cleaned) && /[\d,]+\s+Ducats/i.test(cleaned)) return cleaned;
  }
  const price = getBaroPriceEntry(displayName, dropIndexKey, wikiBaroIndex);
  if (price) return `Sold by Baro Ki'Teer ${formatBaroPriceClause(price)}.`;
  return null;
}

function getAcquisitionInfoRaw(dropIndexKey, displayName, dropIndex, overridesData, recipeResultIndex, marketIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, exportVendorIndex, alwaysAvailableIndex, glyphSupplementIndex, wikiBlueprintIndex, wikiResearchIndex, relicStateIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, exaltedWeaponIndex, exportComponentIndex) {
  const recipe = recipeResultIndex?.get(canonicalPath(dropIndexKey)) || getItemRecipe(dropIndexKey);
  const directRelicState = relicStateIndex?.get(canonicalPath(dropIndexKey));
  if (isConfirmedVaultedRelic(directRelicState)) {
    return vaultedAcquisitionInfo(recipe, dropIndexKey, displayName, relicSellerSources(displayName, wikiVendorIndex));
  }
  const verifiedRoutes = getVerifiedRoutes(dropIndexKey, displayName);
  if (verifiedRoutes?.length) {
    return {
      sources: verifiedRoutes.map((route) => ({ ...route })),
      recipe: recipe || null,
      wikiLink: verifiedRoutes.find((route) => route.reviewSource?.url)?.reviewSource?.url
        ? { url: verifiedRoutes.find((route) => route.reviewSource?.url).reviewSource.url, isDirect: true }
        : getWikiLink(dropIndexKey, displayName),
    };
  }
  // A Flawed mod (.../Mods/**/Beginner/...) has the same display name as the
  // normal mod, so name-keyed overrides and drop data describe the wrong item.
  // The Iron Wake Flawed Mod vendor manifest is the DE record of where it is
  // sold; the one export entry outside that manifest is the April Fools
  // reward Ammo Drum.
  if (FLAWED_MOD_PATH.test(canonicalPath(dropIndexKey) || '')) {
    const flawedRoutes = exportVendorIndex?.get(canonicalPath(dropIndexKey));
    if (flawedRoutes?.length) {
      // One plain place sentence, same shape as the other place entries.
      const credits = flawedRoutes.find((route) => route.flawedCredits)?.flawedCredits;
      return {
        sources: [{
          type: 'non-drop',
          text: `Mod storage box near Cressa Tal, Iron Wake${credits ? `, ${credits.toLocaleString('en-US')} credits` : ''}`,
          source: flawedRoutes[0].source,
        }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    if (canonicalPath(dropIndexKey) === FLAWED_AMMO_DRUM) {
      return {
        sources: [{ type: 'non-drop', text: 'Reward for completing a one-hour Survival during the April Fools event.', source: 'Warframe Wiki' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
  }
  const resourceRoute = isResourceItem(dropIndexKey, displayName, wikiResourceIndex, exportComponentIndex);
  // The bare-displayName key is unsafe on its own: it's shared across every
  // item that happens to have this exact display name (e.g. a Warframe and
  // an unrelated Prex Card can both be "Follie"), so a more specific,
  // type-scoped key must win when one exists. Confirmed live: without this
  // ordering, ~34 items showed a bundle/promo blurb meant for a cosmetic
  // variant instead of their own correct `${displayName}|Blueprint` entry
  // sitting right next to it in the same file.
  const rawOverrideText = overrideTextFor(overridesData, { dropIndexKey, displayName, resourceRoute });
  const cleanedOverrideText = typeof rawOverrideText === 'string'
    ? toCurrentSourceSentences(rawOverrideText).join(' ')
    : null;
  const marketArmorOverride = typeof rawOverrideText === 'string'
    && /\bmarket\b/i.test(rawOverrideText)
    && /\b(?:armor|armour)\b/i.test(rawOverrideText)
    && /\bfor\s*[.,]/i.test(rawOverrideText);
  const overrideHasMoreSources = typeof rawOverrideText === 'string' && /\+\d+ more sources?/i.test(rawOverrideText);
  const liveSourceKeys = [canonicalPath(dropIndexKey), dropIndexKey, `display:${normalizeDisplayName(displayName)}`].filter(Boolean);
  const hasLiveDropSources = liveSourceKeys.some((key) => (dropIndex?.[key] || []).length > 0);
  const isSalvageResource = canonicalPath(dropIndexKey) === '/Lotus/Types/Items/MiscItems/Salvage';
  // A hand-written summary is allowed when it is the only route, but its
  // truncated count must never hide live rows that the drawer can render.
  const overrideText = (overrideHasMoreSources && hasLiveDropSources) || (isSalvageResource && hasLiveDropSources)
    ? null
    : cleanedOverrideText || (marketArmorOverride ? rawOverrideText : null);
  // Component overrides written for an item's old recipe summary sometimes
  // say "Market purchase" even when the component itself is a resource. If
  // the exact resource has a structured Wiki acquisition record, let that
  // record describe the resource instead of inheriting the parent weapon's
  // Market route.
  const displayLowerForOverride = normalizeDisplayName(displayName);
  const hasStructuredResourceRoute = wikiResourceIndex?.has(displayLowerForOverride);
  const resourceOverrideIsMarketOnly = hasStructuredResourceRoute
    && typeof overrideText === 'string'
    && /market purchase/i.test(overrideText);
  // Clan-research overrides predate the structured research table and can
  // omit the exact lab, cost, prerequisite, and research time. Prefer the
  // exact display-name research record whenever one exists.
  const researchOverrideHasStructuredRoute = wikiResearchIndex?.has(displayLowerForOverride)
    && typeof overrideText === 'string'
    && /^(?:clan research|dojo research)\b/i.test(overrideText.trim());
  const marketOverrideMatch = typeof overrideText === 'string'
    ? overrideText.match(/^Purchase the blueprint from the Market for ([\d,]+) Credits, or buy the complete .*? for ([\d,]+) Platinum\b/i)
    : null;
  const marketEntry = marketIndex?.get(canonicalPath(dropIndexKey));
  const marketOverrideIsExportVerified = marketOverrideMatch
    && recipe?.blueprintCost === Number(marketOverrideMatch[1].replaceAll(',', ''))
    && marketEntry
    && Number(marketEntry.amount) === Number(marketOverrideMatch[2].replaceAll(',', ''))
    && (marketEntry.currency || 'Platinum') === 'Platinum';
  const baroOverrideHasStructuredRoute = typeof overrideText === 'string'
    && /^Baro\b/i.test(overrideText.trim())
    && (wikiBaroIndex?.has(displayLowerForOverride)
      || wikiBaroIndex?.has(`${displayLowerForOverride} relic`)
      || bundledWikiBaroIndex.has(displayLowerForOverride)
      || bundledWikiBaroIndex.has(`${displayLowerForOverride} relic`));
  // Some TennoGen overrides are a raw, unformatted dump of wiki infobox
  // fields (author/round/batch/price run together with no punctuation) -
  // e.g. "Designed by X and Y Round 22 [Batch 1] $2.99 (PC) Platinum 35
  // (Console)". The structured TennoGen index has the same information
  // (pcPrice/consolePrice) cleanly, so prefer it over the raw override text
  // exactly like the Baro/vendor/research structured-route checks above.
  const structuredTennoGenForOverride = wikiTennoGenIndex?.get(displayLowerForOverride);
  const tennoGenOverrideHasStructuredRoute = !!structuredTennoGenForOverride;
  const structuredVendorsForOverride = wikiVendorIndex?.get(displayLowerForOverride);
  const vendorOverrideHasStructuredRoute = Array.isArray(structuredVendorsForOverride)
    && structuredVendorsForOverride.length > 0;
  const marketMentioned = typeof overrideText === 'string'
    && /market purchase|market bundle|complete .*market/i.test(overrideText);
  // Broader than `marketMentioned` above (which only matches specific
  // phrasings used elsewhere in this function) - this just checks whether
  // the override text mentions a Market route in any form at all. Used to
  // stop the baro/tennoGen/vendor structured-route branches below from
  // fully replacing an override that ALSO has a real Market route the
  // structured indices don't know about (GitHub issue #109: confirmed on
  // Mag, whose override "Blueprint purchasable from Market for 75 Platinum
  // or Purchased from Conclave..." was being truncated to just "Sold by
  // Conclave." because `vendorOverrideHasStructuredRoute` fired and fully
  // replaced the text instead of merging with it).
  const overrideMentionsMarketRoute = typeof overrideText === 'string'
    && /\bmarket\b/i.test(overrideText);
  const overrideForbidsBlueprint = typeof overrideText === 'string'
    && /fully built|no blueprint/i.test(overrideText);
  const marketAmount = marketEntry ? Number(marketEntry.amount) : 0;
  const marketCurrency = marketEntry?.currency || 'Platinum';
  const marketRouteCanBeRendered = marketMentioned && marketAmount > 0
    && (!recipe || (recipe.blueprintMarketEligible !== false && Number(recipe.blueprintCost) > 0) || !/blueprint/i.test(overrideText));

  // A blueprint part is a separate inventory item, but its verified
  // acquisition routes belong to the Warframe/weapon result that the recipe
  // builds. Reverse-link only the main blueprint paths; chassis, neuroptics,
  // systems and other component blueprints retain their existing behavior.
  // Main blueprints outside /Recipes/ (dojo-research weapons under
  // /Weapons/ClanTech/, Sentinel and Archwing blueprints) are recognised by
  // what their recipe builds: a weapon, Warframe/Archwing or Sentinel record.
  // Part blueprints build a part, so they stay excluded.
  const blueprintByResult = /Blueprint$/.test(canonicalPath(dropIndexKey) || '') && !isMainBlueprintUniqueName(dropIndexKey)
    ? findRecipeByBlueprint(recipeResultIndex, dropIndexKey)
    : null;
  const blueprintBuildsFinishedItem = /^\/Lotus\/(?:Weapons|Powersuits|Types\/Sentinels)\//.test(blueprintByResult?.resultType || '');
  const reverseBlueprintRecipe = isMainBlueprintUniqueName(dropIndexKey)
    ? findRecipeByBlueprint(recipeResultIndex, dropIndexKey)
    : (blueprintBuildsFinishedItem ? blueprintByResult : null);
  const resultRecipeCandidates = recipeResultIndex?.resultRecipes?.get(canonicalPath(dropIndexKey)) || [];
  const routeRecipe = reverseBlueprintRecipe
    || resultRecipeCandidates.find((candidate) => candidate?.blueprintMarketEligible !== false && Number(candidate?.blueprintCost) > 0)
    || recipe;
  const routeParentUniqueName = reverseBlueprintRecipe?.resultType || canonicalPath(dropIndexKey);
  const routeParentName = reverseBlueprintRecipe
    ? String(displayName || '').replace(/\s+Blueprint$/i, '').trim()
    : displayName;
  const routeIsWeaponRecipe = /\/Lotus\/Types\/Recipes\/Weapons\//.test(routeRecipe?.blueprintUniqueName || dropIndexKey || '');
  const routeIsExtractorRecipe = /\/Lotus\/Types\/Recipes\/Drones\/Advanced(?:Uc)?ResourceDroneBlueprint$/.test(routeRecipe?.blueprintUniqueName || dropIndexKey || '');
  const routePathEligible = isWarframeOrWeaponUniqueName(routeParentUniqueName)
    || (reverseBlueprintRecipe && /\/Types\/Sentinels\//.test(routeParentUniqueName))
    || routeIsWeaponRecipe
    || routeIsExtractorRecipe
    || isExtractorUniqueName(routeParentUniqueName);
  const routeTable = routePathEligible ? WARFRAME_ACQUISITIONS[normalizeDisplayName(routeParentName)] : null;
  const routeTarget = routePathEligible
    && (routeRecipe || routeTable)
    && (!/\bPrime\b/i.test(routeParentName || '') || isExtractorUniqueName(routeParentUniqueName));
  const tableRouteText = routeTable?.blueprint || routeTable?.general;
  const tableRoutes = splitAcquisitionRouteText(tableRouteText);

  if (routeTarget) {
    const routeSources = [];
    const addRoute = (source) => {
      if (!source?.text) return;
      const key = routeKey(source.text);
      if (!key) return;
      if (source.source === 'manual override' && key.startsWith('market:')
          && routeSources.some((row) => routeKey(row.text) === key)) {
        const routes = splitAcquisitionRouteText(source.text);
        if (routes.length > 1) {
          for (const text of routes) addRoute({ ...source, text });
          return;
        }
      }
      // A priced Market row is more precise than a bare "Market" fragment.
      if (key === 'market' && routeSources.some((row) => routeKey(row.text).startsWith('market:'))) return;
      if (key.startsWith('market:')) {
        for (let i = routeSources.length - 1; i >= 0; i -= 1) {
          if (routeKey(routeSources[i].text) === 'market') routeSources.splice(i, 1);
        }
      }
      if (!routeSources.some((row) => routeKey(row.text) === key)) routeSources.push(source);
    };

    // DE's platinumCost/creditsCost on a weapon or Warframe entry is the price
    // of the finished item. The blueprint's own Market price is the recipe's
    // creditsCost, handled below.
    if (marketEntry && marketAmount > 0) {
      const text = marketCurrency === 'Credits'
        ? `Sold fully built in the in-game Market for ${marketAmount.toLocaleString()} Credits.`
        : `Sold fully built in the in-game Market for ${marketAmount.toLocaleString()} ${marketCurrency}.`;
      addRoute({ type: 'non-drop', text, source: 'DE export Market price' });
    }
    if (routeRecipe?.blueprintMarketEligible !== false && Number(routeRecipe?.blueprintCost) > 0) {
      addRoute({
        type: 'non-drop',
        text: `Blueprint purchasable from Market for ${Number(routeRecipe.blueprintCost).toLocaleString()} Credits.`,
        source: 'DE ExportRecipes blueprint creditsCost',
      });
    }
    for (const text of tableRoutes) {
      addRoute({ type: 'override', text, source: 'warframe/weapon acquisition table' });
    }

    // Preserve verified routes already attached to the result item. This is
    // needed for routes such as Conclave or a quest that are more detailed in
    // the existing override than in the compact blueprint table.
    if (reverseBlueprintRecipe) {
      const parentInfo = getAcquisitionInfo(
        routeParentUniqueName,
        routeParentName,
        dropIndex,
        overridesData,
        recipeResultIndex,
        marketIndex,
        bundleIndex,
        syndicateIndex,
        wikiSigilIndex,
        wikiVendorIndex,
        wikiTennoGenIndex,
        wikiBaroIndex,
        exportVendorIndex,
        alwaysAvailableIndex,
        glyphSupplementIndex,
        wikiBlueprintIndex,
        wikiResearchIndex,
        relicStateIndex,
        wikiResourceIndex,
        wikiPageAcquisitionIndex,
        wikiAcquisitionStatusIndex,
        exaltedWeaponIndex,
        undefined,
      );
      for (const source of parentInfo.sources || []) {
        if (source.part || source.type === 'status' || source.type === 'unresearched') continue;
        // The built item's own Market price is not a way to get the blueprint.
        if (/^(?:Sold fully built in the in-game Market|Buy the complete Sentinel|The built weapon is also sold)\b/.test(source.text || '')) continue;
        addRoute(source);
      }
    } else if (typeof overrideText === 'string' && !/^UNKNOWN\b/i.test(overrideText.trim())
        && !(canonicalPath(dropIndexKey) === '/Lotus/Types/Friendly/PlayerControllable/Weapons/DuviriDualSwords'
          && /^Not currently obtainable\./i.test(overrideText.trim()))) {
      const overrideRoutes = [overrideText];
      for (const text of overrideRoutes) addRoute({ type: 'override', text, source: 'manual override' });
    }

    // Keep any direct DE/drop rows that are already attached to this exact
    // result or blueprint key; adding the new blueprint routes must not hide a
    // separate verified mission or relic acquisition.
    for (const key of new Set([routeParentUniqueName, canonicalPath(dropIndexKey)])) {
      for (const source of dropIndex?.[key] || []) {
        if (!source.part) addRoute(source);
      }
    }
    if (routeSources.length > 0) {
      // DE vendor offers for the item, its blueprint, or the result it builds
      // (e.g. Teshin's Cave for Duviri weapons). Added only when this block is
      // already answering, so a vendor row never cuts off the wiki sources
      // further down for items this block would otherwise pass on.
      for (const vendorKey of new Set([
        canonicalPath(dropIndexKey),
        canonicalPath(routeParentUniqueName),
        canonicalPath(routeRecipe?.blueprintUniqueName),
      ])) {
        if (!vendorKey) continue;
        for (const route of exportVendorIndex?.get(vendorKey) || []) {
          // Nightwave Cred manifests span past seasons (one price row per old
          // Cred currency) and event manifests may be past events; neither is
          // added next to a permanent route here. Both still reach items with
          // no other route through the later fallbacks.
          if (/\/RadioLegion|\/Events\//.test(route.source || '')) continue;
          addRoute({ type: 'non-drop', ...route });
        }
      }
      return { sources: routeSources, recipe: recipe || null, wikiLink: getWikiLink(dropIndexKey, displayName) };
    }
  }

  // An exact, source-backed acquisition record outranks an older manual
  // override for the same DE object. Keep the path match strict: this is not
  // a name/category rule and cannot bleed into similarly named variants.
  const verifiedAggregateWiki = WIKI_VERIFIED_ACQUISITIONS.get(canonicalPath(dropIndexKey));
  const extractorAcquisition = bundledWikiExtractorIndex.get(normalizeDisplayName(displayName));
  if (extractorAcquisition?.sources?.length) {
    return {
      sources: extractorAcquisition.sources.map((text) => ({ type: 'non-drop', text, source: `Warframe Wiki (${extractorAcquisition.url})` })),
      recipe: recipe || null,
      wikiLink: { url: extractorAcquisition.url, isDirect: true },
    };
  }
  if (verifiedAggregateWiki && !verifiedAggregateWiki.appendRankIfMissing && overrideText && !resourceOverrideIsMarketOnly && !researchOverrideHasStructuredRoute) {
    return {
      sources: [{ type: 'non-drop', text: verifiedAggregateWiki.text, source: verifiedAggregateWiki.source }],
      recipe: recipe || null,
      wikiLink: { url: verifiedAggregateWiki.url, isDirect: true },
    };
  }
  // Some historical overrides intentionally record an unresolved lookup as
  // `UNKNOWN (...)`. That is audit evidence, not an acquisition route, and
  // must not be rendered as if it tells the player how to obtain the item.
  if (overrideText && !resourceOverrideIsMarketOnly && !researchOverrideHasStructuredRoute && !/^UNKNOWN\b/i.test(overrideText.trim())) {
    const armorBundleText = formatArmorBundleOverride(rawOverrideText, bundleIndex, dropIndexKey, marketEntry);
    if (armorBundleText) {
      return {
        sources: [{ type: 'non-drop', text: armorBundleText, source: 'DE ExportBundles + DE export Market price' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    if (marketOverrideIsExportVerified) {
      return {
        sources: [{ type: 'non-drop', text: overrideText, source: 'DE ExportRecipes exact blueprint cost + DE Market price' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    if (marketRouteCanBeRendered) {
      const marketText = recipe?.blueprintCost > 0 && !overrideForbidsBlueprint
        ? `Purchase the blueprint from the Market for ${Number(recipe.blueprintCost).toLocaleString()} Credits, or buy the complete item for ${marketAmount.toLocaleString()} ${marketCurrency}.`
        : `Purchase the complete item from the in-game Market for ${marketAmount.toLocaleString()} ${marketCurrency}.`;
      return {
        sources: [{ type: 'non-drop', text: marketText, source: 'DE ExportRecipes exact blueprint cost + DE Market price' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    if (baroOverrideHasStructuredRoute && !overrideMentionsMarketRoute) {
      const baroOverrideHasPrice = /[\d,]+\s+Credits/i.test(overrideText) && /[\d,]+\s+(?:Orokin\s+)?Ducats/i.test(overrideText);
      const pricedText = baroOverrideHasPrice ? overrideText : (getBaroPricedAcquisitionText(displayName, dropIndexKey, wikiBaroIndex) || "Sold by Baro Ki'Teer.");
      return {
        sources: [{ type: 'non-drop', text: pricedText, source: 'Warframe Wiki Baro acquisition index' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    if (tennoGenOverrideHasStructuredRoute && !overrideMentionsMarketRoute) {
      const price = structuredTennoGenForOverride.pcPrice || structuredTennoGenForOverride.consolePrice;
      const priceText = price ? ` for ${price}` : '';
      return {
        sources: [{ type: 'non-drop', text: `TennoGen skin - purchased via Steam Workshop/console store${priceText}.`, source: 'Warframe Wiki' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    if (vendorOverrideHasStructuredRoute && !overrideMentionsMarketRoute) {
      // TASK-148: the wiki vendor index only names the seller, so merge the
      // game's own rank + price for this exact item (ExportSyndicates favour
      // first, then the ExportVendors offer price). Nothing is invented: when
      // the game has neither, the text is the original "Sold by <name>.".
      const favour = syndicateIndex?.get(canonicalPath(dropIndexKey));
      const exportOffer = (exportVendorIndex?.get(canonicalPath(dropIndexKey)) || []).find((route) => !route.viaBundle && route.priceClause);
      const rankText = favour ? (favour.level === 0 ? ' at Rank 0 (Neutral)' : ` at Rank ${favour.level}+`) : '';
      const priceText = favour?.standingCost > 0
        ? ` for ${Number(favour.standingCost).toLocaleString('en-US')} standing`
        : (exportOffer?.priceClause?.length <= 120 ? exportOffer.priceClause : '');
      return {
        sources: [{ type: 'non-drop', text: `Sold by ${structuredVendorsForOverride.join(' and ')}${structuredVendorsForOverride.length === 1 ? rankText + priceText : ''}.`, source: 'Warframe Wiki vendor acquisition index' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    const overrideRoutes = [overrideText];
    const overrideSources = overrideRoutes.map((text) => ({ type: 'override', text, source: 'manual override' }));
    // TASK-59-PARTS: this return used to replace everything with the
    // hand-written sentence, so the part blueprint's own live DE reward rows
    // (Scoria's Angel / Saya's Visions) disappeared. For the hand-routed
    // weapon part blueprints keep those direct rows - and the DE vendor
    // purchase - next to the override line.
    const directDropRows = [];
    if (isHandRoutedWeaponPartPath(dropIndexKey)) {
      for (const key of new Set([routeParentUniqueName, canonicalPath(dropIndexKey)])) {
        for (const source of dropIndex?.[key] || []) {
          if (!source.part && !directDropRows.some((row) => JSON.stringify(row) === JSON.stringify(source))) directDropRows.push(source);
        }
      }
    }
    return {
      sources: [...overrideSources, ...directDropRows, ...handRoutedPartVendorRows(dropIndexKey, exportVendorIndex)],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const exaltedFrames = exaltedWeaponIndex?.get(canonicalPath(dropIndexKey));
  if (exaltedFrames?.length) {
    return {
      sources: [{ type: 'non-drop', text: `Granted with ${exaltedFrames.join(' or ')}.`, source: 'DE export' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // drops.wf (DropsAll.json, official warframestat.us mirror) is checked
  // before the bundled warframe-items package below, but only after a
  // manual override/exalted-weapon grant has had its chance above: a
  // hand-verified override can correctly combine multiple valid routes
  // (e.g. Mag: "Market for 75 Platinum OR Conclave for standing") which
  // drops.wf's single-route-per-item data cannot express on its own -
  // checking drops.wf before the override silently drops whichever route
  // the override captured that drops.wf doesn't also have (confirmed
  // 2026-09-14: reordering drops.wf ahead of overrides made Mag's drawer
  // show only "Conclave" and lose the Market route entirely). warframe-items
  // conflates guaranteed Syndicate/vendor standing purchases with real
  // mission/enemy drops (both show as chance:1/100% entries with no type
  // distinction), which caused ~78% of merged mod overrides to be silently
  // shadowed by wrong vendor-as-drop entries (found 2026-09-10, e.g.
  // "Abating Link" showing a drop table instead of "Sold by New Loka and
  // The Perrin Sequence") - drops.wf tags syndicate offerings with their own
  // `type: 'syndicate'` distinct from real drops, so for anything with no
  // override, prefer it over warframe-items whenever it has data.
  const norm = canonicalPath(dropIndexKey);
  const displayLower = normalizeDisplayName(displayName);
  // A refined relic (Exceptional/Flawless/Radiant) is never dropped directly
  // - only the base (Intact) relic drops from missions, and refinement to a
  // higher quality happens afterward with Void Traces. Strip the quality
  // suffix so these resolve to the same drop sources as the base relic
  // instead of coming back with no data of their own.
  const REFINEMENT_SUFFIX = /\s+(Exceptional|Flawless|Radiant)$/i;
  const refinementMatch = displayLower?.match(REFINEMENT_SUFFIX);
  const baseRelicDisplay = refinementMatch ? displayLower.slice(0, -refinementMatch[0].length) : null;
  const displayKeys = displayLower ? [
    'display:' + displayLower,
    ...(displayLower.endsWith(' relic') ? ['display:' + displayLower.slice(0, -6)] : []),
    ...(baseRelicDisplay ? ['display:' + baseRelicDisplay] : []),
  ] : [];
  // Sources can exist under a real quality-specific DE path and under the
  // synthetic display key used by the relic cards. Merge all keys so a
  // partial exact match cannot hide mission sources in the fallback key.
  // A Foundry result and its blueprint are distinct DE uniqueNames, while
  // inventory/catalog callers may ask for either one. The drop parser stores
  // structured component sources on the recipe resultType, so include both
  // recipe identities here without collapsing their `part` metadata.
  const sourceKeys = [norm, dropIndexKey, recipe?.resultType, recipe?.blueprintUniqueName, recipe?.uniqueName, ...displayKeys].filter(Boolean);
  const wikiPageAcquisition = wikiPageAcquisitionIndex?.get(displayLower) || bundledWikiPageIndex.get(displayLower);
  const wikiPageSupplementSources = Array.isArray(wikiPageAcquisition?.sources)
    ? wikiPageAcquisition.sources.map((source) => ({ type: 'non-drop', text: source.text, source: source.source || 'Warframe Wiki' }))
    : [];
  const dropSources = [];
  const seenSources = new Set();
  for (const key of sourceKeys) {
    for (const source of dropIndex?.[key] || []) {
      if (source?.type === 'relic') { dropSources.push(source); continue; }
      const signature = JSON.stringify(source);
      if (!seenSources.has(signature)) {
        seenSources.add(signature);
        dropSources.push(source);
      }
    }
  }
  const itemDrops = getItemDrops(dropIndexKey) || getBundledResourceDrops(dropIndexKey);
  const bundledResource = bundledWikiResourceSourcesIndex.get(displayLower)
    || (() => {
      const legacy = wikiResourceIndex?.get(displayLower) || bundledWikiResourceIndex.get(displayLower);
      return legacy?.location ? { foundText: legacyResourceText(legacy.location), drops: [], otherSections: [], url: getWikiLink(dropIndexKey, displayName)?.url } : null;
    })();
  if (hasOnlyConfirmedVaultedRelicSources(dropSources, relicStateIndex)) {
    const sources = normalizeRelicSources(dropSources)
      .map(({ __relicSignature, state, chance, ...source }) => source);
    return vaultedAcquisitionInfo(recipe, dropIndexKey, displayName, [...sources, ...wikiPageSupplementSources]);
  }
  if (resourceRoute
    && (dropSources.length > 0 || itemDrops?.length > 0 || bundledResource)) {
    const deSources = itemDrops?.length > 0 ? itemDrops : dropSources;
    return {
      sources: [
        ...buildResourceSources(displayName, bundledResource, deSources, wikiPageSupplementSources),
        ...directVendorRowsForDrop(dropIndexKey, recipe, exportVendorIndex),
      ],
      recipe: recipe || null,
      wikiLink: bundledResource?.url
        ? { url: bundledResource.url, isDirect: true }
        : getWikiLink(dropIndexKey, displayName),
    };
  }
  // dropSources is built by concatenating dropIndex[key] for several key
  // aliases in whatever order those keys happen to be checked - never sorted
  // by chance. Both drawers (AcquisitionDrawer.jsx, PreviewAcquisitionDrawer.jsx)
  // show sources[0] as the prominent "featured" best pick, so an unsorted list
  // can highlight a worse drop location than one further down the same list.
  // Stable sort descending by chance; entries with no finite chance (e.g. a
  // vendor/Baro/non-drop source mixed in) keep their relative position at the
  // back instead of being treated as chance 0 and outranking a real low-chance
  // drop.
  dropSources.sort((a, b) => {
    const chanceA = Number(a?.chance);
    const chanceB = Number(b?.chance);
    if (!Number.isFinite(chanceA) && !Number.isFinite(chanceB)) return 0;
    if (!Number.isFinite(chanceA)) return 1;
    if (!Number.isFinite(chanceB)) return -1;
    return chanceB - chanceA;
  });
  if (dropSources && dropSources.length > 0) {
    // Relic normalization already removes relic-only chances. Keep the
    // published chances on mission and other non-relic drop rows.
    const sourcesWithoutInternalFields = normalizeRelicSources(dropSources).map(({ __relicSignature, state, ...source }) => source);
    const usedBaseRelicFallback = baseRelicDisplay && !dropIndex?.['display:' + displayLower]?.length;
    const sources = usedBaseRelicFallback
      ? [{ type: 'status', text: `Refined from ${baseRelicDisplay.replace(/\b\w/g, (c) => c.toUpperCase())} using Void Traces - not obtained directly at this quality.`, source: 'Relic refinement mechanic' }, ...sourcesWithoutInternalFields]
      : sourcesWithoutInternalFields;
    // TASK-59-PARTS: this return outranks the late ExportVendors fallback,
    // so a part blueprint whose only purchase record is the DE vendor
    // manifest (Hunhow vendor / Five Fates offerings for the Wrath Blade and
    // Amanata Handle blueprints) lost it to the reward-table rows. For the
    // hand-routed weapon part blueprints, keep the DE vendor row next to the
    // reward rows instead of hiding it.
    sources.push(...directVendorRowsForDrop(dropIndexKey, recipe, exportVendorIndex));
    // recipe must travel with drop sources: both drawers hide the whole Crafting
    // Requirements section (a Warframe's Neuroptics/Chassis/Systems parts) when it is missing.
    return { sources: [...sources, ...wikiPageSupplementSources], recipe: recipe || null, wikiLink: wikiPageAcquisition?.url
      ? { url: wikiPageAcquisition.url, isDirect: true }
      : getWikiLink(dropIndexKey, displayName) };
  }

  if (itemDrops) {
    return { sources: itemDrops.map((source) => source.source ? source : { ...source, source: 'warframe-items' }), recipe: recipe || null, wikiLink: getWikiLink(dropIndexKey, displayName) };
  }

  // Prime weapon/Warframe component blueprints (Barrel, Chassis Blueprint,
  // etc.) aren't in warframe-items-acquisition.json, so dropSources above is
  // empty for them. Resolve the real per-relic drop list from the Wiki's own
  // Void data before falling back to any generic recipe/status text.
  const primeComponentKey = parsePrimeComponentLeaf(dropIndexKey);
  if (primeComponentKey) {
    const primeEntry = primeRelicDropIndex.get(`${primeComponentKey.itemLeaf}|${primeComponentKey.partKey}`);
    if (primeEntry) {
      return {
        sources: primeEntry.drops.map((d) => ({ type: 'relic', relicName: d.relicName, rarity: d.rarity, source: 'Warframe Wiki Void relic data' })),
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
  }

  const verifiedDisposition = WIKI_VERIFIED_DISPOSITIONS.get(canonicalPath(dropIndexKey));
  if (verifiedDisposition) {
    return {
      sources: [{ type: 'status', text: verifiedDisposition.text, source: verifiedDisposition.source || 'Verified disposition' }],
      recipe: recipe || null,
      wikiLink: { url: verifiedDisposition.url, isDirect: true },
    };
  }

  if (verifiedAggregateWiki && !verifiedAggregateWiki.appendRankIfMissing) {
    return {
      sources: [{ type: 'non-drop', text: verifiedAggregateWiki.text, source: verifiedAggregateWiki.source }],
      recipe: recipe || null,
      wikiLink: { url: verifiedAggregateWiki.url, isDirect: true },
    };
  }

  // Explicit Wiki acquisition prose is more useful than a generic recipe
  // summary because it can explain how the blueprint is obtained or unlocked.
  if (wikiPageSupplementSources.length) {
    return {
      sources: wikiPageSupplementSources,
      recipe: recipe || null,
      wikiLink: wikiPageAcquisition.url
        ? { url: wikiPageAcquisition.url, isDirect: true }
        : getWikiLink(dropIndexKey, displayName),
    };
  }
  if (wikiPageAcquisition?.text) {
    if (['Disposition', 'Verification status'].includes(wikiPageAcquisition.section)) {
      return {
        sources: [{ type: 'status', text: wikiPageAcquisition.text, source: wikiPageAcquisition.section === 'Disposition' ? 'Warframe Wiki disposition' : 'Warframe Wiki verification status' }],
        recipe: recipe || null,
        wikiLink: wikiPageAcquisition.url
          ? { url: wikiPageAcquisition.url, isDirect: true }
          : getWikiLink(dropIndexKey, displayName),
      };
    }
    return {
      sources: [{ type: 'non-drop', text: wikiPageAcquisition.text, source: wikiPageAcquisition.source || 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: wikiPageAcquisition.url
        ? { url: wikiPageAcquisition.url, isDirect: true }
        : getWikiLink(dropIndexKey, displayName),
    };
  }

  const wikiDescriptionAcquisition = bundledWikiDescriptionIndex.get(canonicalPath(dropIndexKey));
  const wikiDescriptionText = typeof wikiDescriptionAcquisition === 'string' ? wikiDescriptionAcquisition : wikiDescriptionAcquisition?.text;
  if (wikiDescriptionText) {
    return {
      sources: [{ type: 'non-drop', text: wikiDescriptionText, source: wikiDescriptionAcquisition?.source || 'Warframe Wiki Repo (WFCD exact uniqueName description)' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // Some craftable resources are represented in the Wiki vendor data by the
  // blueprint's inventory name (for example "Adramal Alloy X20 Blueprint"),
  // so check those concrete acquisition records before falling back to the
  // generic recipe description.
  const vendorKeys = [
    displayLower,
    `${displayLower} blueprint`,
    `${displayLower} x20 blueprint`,
    `${displayLower} relic`,
  ];
  const vendorKey = vendorKeys.find((key) => wikiVendorIndex?.has(key));
  const vendors = vendorKey ? wikiVendorIndex.get(vendorKey) : null;
  if (vendors?.length) {
    // TASK-148: the wiki names the vendor but carries no price/rank of its
    // own here, and the game export does have both for these offers. Merge
    // them into the same sentence instead of returning a bare "Sold by X.":
    // rank + standing come from the ExportSyndicates favour record for this
    // exact item, the price otherwise from the item's ExportVendors offer.
    // Never invent either half - when the game has neither, the line stays
    // exactly as it was.
    const key = canonicalPath(dropIndexKey);
    const favour = syndicateIndex?.get(key);
    const exportOffer = (exportVendorIndex?.get(key) || []).find((route) => !route.viaBundle && route.priceClause);
    const rankText = favour ? (favour.level === 0 ? ' at Rank 0 (Neutral)' : ` at Rank ${favour.level}+`) : '';
    const priceText = favour?.standingCost > 0
      ? ` for ${Number(favour.standingCost).toLocaleString('en-US')} standing`
      : (exportOffer?.priceClause?.length <= 120 ? exportOffer.priceClause : '');
    return {
      sources: [{ type: 'non-drop', text: (vendorKey === displayLower || vendorKey === `${displayLower} relic`) ? `Sold by ${vendors.join(' and ')}${vendors.length === 1 ? rankText + priceText : ''}.` : `Blueprint sold by ${vendors.join(' and ')}${vendors.length === 1 ? rankText + priceText : ''}.`, source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // Apply only after concrete Wiki/vendor evidence has had a chance to win.
  // For example, Focus lens paths have a stable DE classification, but a
  // specific vendor record is more useful than the broad Focus-tree label.
  if (/\/Upgrades\/Focus\/.*LensLua$/.test(dropIndexKey || '')) {
    return {
      sources: [{ type: 'non-drop', text: 'Blueprint reward from Lua/Apollo (Disruption), Rotation C (Rare, 7.16%); craft using an Eidolon Focus Lens.', source: 'Warframe Wiki (https://wiki.warframe.com/w/Lua_Lens)' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }
  const nonDrop = NON_DROP_PATTERNS.find((p) => p.test(dropIndexKey));
  if (nonDrop) {
    return { sources: [{ type: 'non-drop', text: nonDrop.text, source: 'DE export path rule' }], recipe: recipe || null, wikiLink: getWikiLink(dropIndexKey, displayName) };
  }

  const marketPrice = marketIndex?.get(canonicalPath(dropIndexKey));
  if (INCARNON_GENESIS_PATTERN.test(canonicalPath(dropIndexKey) || '')) {
    return {
      sources: [{
        type: 'non-drop',
        text: "Earn this Incarnon Genesis from the rotating Steel Path Circuit reward choices after unlocking The Duviri Paradox, Angels of the Zariman, and Steel Path. Alternatively, purchase it from Cavalero in the Chrysalith for 120 Platinum, once per adapter.",
        source: 'Warframe Wiki Incarnon Genesis acquisition rules',
      }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }
  // A direct Market price is not the most useful route when the same exact
  // object has a structured Clan-research record; let that record render the
  // lab, prerequisites, costs, and research materials below.
  if (marketPrice && !marketPrice.unpriced && !wikiResearchIndex?.has(displayLower)) {
    const amount = typeof marketPrice === 'number' ? marketPrice : marketPrice.amount;
    const currency = typeof marketPrice === 'number' ? 'Platinum' : marketPrice.currency;
    return {
      sources: [{ type: 'non-drop', text: `Sold in the in-game Market for ${Number(amount).toLocaleString()} ${currency}.`, source: 'DE export' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const bundleInfo = getBundleInfo(bundleIndex, dropIndexKey);
  if (bundleInfo?.name && bundleInfo.available !== false && !wikiResearchIndex?.has(displayLower)) {
    return {
      sources: [{ type: 'non-drop', text: bundleInfo.amount > 0
        ? `Sold as part of the "${bundleInfo.name}" Market bundle for ${Number(bundleInfo.amount).toLocaleString()} ${bundleInfo.currency || 'Platinum'}.`
        : `Sold as part of the "${bundleInfo.name}" Market bundle.`, source: 'DE export' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const favour = syndicateIndex?.get(canonicalPath(dropIndexKey));
  if (favour) {
    // rankUpReward doesn't mean "free" - 1,393 of 1,412 rankUpReward:true
    // entries still have a real standingCost (confirmed against the full
    // export), so it only means "unlocked for purchase at this rank", same
    // as rankUpReward:false. Base the wording on the actual cost instead.
    const text = favour.standingCost > 0
      ? `Sold by ${favour.syndicateName} at Rank ${favour.level}+ for ${favour.standingCost} standing.`
      : `Unlocked at Rank ${favour.level} with ${favour.syndicateName}.`;
    return { sources: [{ type: 'non-drop', text, source: 'DE export' }], recipe: recipe || null, wikiLink: getWikiLink(dropIndexKey, displayName) };
  }

  const baroRelicKey = displayLower?.endsWith(' relic') ? displayLower : `${displayLower} relic`;
  if (wikiBaroIndex?.has(displayLower) || wikiBaroIndex?.has(baroRelicKey)
    || bundledWikiBaroIndex.has(displayLower) || bundledWikiBaroIndex.has(baroRelicKey)
    || BARO_LOGIN_MUSIC_PATTERN.test(canonicalPath(dropIndexKey) || '')) {
    const pricedText = getBaroPricedAcquisitionText(displayName, dropIndexKey, wikiBaroIndex) || "Sold by Baro Ki'Teer.";
    return {
      sources: [{ type: 'non-drop', text: pricedText, source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const wikiSigilCategory = wikiSigilIndex?.get(displayLower);
  if (wikiSigilCategory) {
    return {
      sources: [{ type: 'non-drop', text: `Listed under ${wikiSigilCategory} on the Warframe wiki.`, source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const variantAcquisition = VARIANT_ACQUISITION_PATTERNS.find((p) => p.test(dropIndexKey, displayName));
  if (variantAcquisition) {
    return {
      sources: [{ type: 'non-drop', text: variantAcquisition.text, source: 'DE export variant identity' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // Agile/Noble Animation Sets are a uniform, wiki-verified mechanic
  // (https://wiki.warframe.com/w/Animation_Set): innately unlocked for free
  // on the Warframe they belong to, and purchasable from the Market for 50
  // Platinum (35 for Equinox's sets specifically - the wiki's one stated
  // numeric exception) to use on other Warframes. Excalibur Umbra's sets are
  // a separate special case, unlocked for every Warframe on completing The
  // Sacrifice quest. This is a real, confirmed, general game mechanic - not
  // a per-item guess - so it's safe to apply to all matching entries at
  // once, unlike the individual acquisition_overrides.json text fixes
  // elsewhere in this file which are verified one item at a time. Checked
  // ahead of the alwaysAvailableIndex block below because these entries
  // (mostly) have a `requirement` gate that would otherwise just fall
  // through to an honest-but-empty "no data" state - confirmed live 2026-09-02
  // that state covers 97% of these 150 real entries, which is correct but
  // useless; this replaces "no data" with the real mechanic instead.
  const animSetMatch = displayName?.match(/^(.+?) (Agile|Noble) Animation Set$/);
  if (animSetMatch && /(AgileAnims|NobleAnims)$/.test(canonicalPath(dropIndexKey))) {
    const warframeName = animSetMatch[1];
    let text;
    if (warframeName === 'Excalibur Umbra') {
      text = 'Innately unlocked for every Warframe after completing The Sacrifice quest.';
    } else {
      const price = warframeName.startsWith('Equinox') ? 35 : 50;
      text = `Innate for ${warframeName}; purchasable from the Market for ${price} Platinum to use on other Warframes.`;
    }
    return {
      sources: [{ type: 'non-drop', text, source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  if (alwaysAvailableIndex?.has(canonicalPath(dropIndexKey))) {
    const requirementUniqueName = alwaysAvailableIndex.get(canonicalPath(dropIndexKey));
    // `alwaysAvailable: true` only means "no acquisition needed" when there's
    // no `requirement` gate. 151 real entries (mostly per-Warframe Agile/Noble
    // Animation Sets, now handled above) also need a separate "Unlock..."
    // item first - and that requirement item is itself absent from the
    // primary export for most of them (confirmed: not a real ExportCustoms
    // key, only referenced by this field), so there's no concrete route to
    // describe here. Don't claim direct availability in that case; fall
    // through to the rest of this function's checks (and its honest
    // empty-state fallback) instead of asserting something false.
    // A second, distinct false-positive shape: 18 real entries under
    // /Armor/WarframeDefaults/ (e.g. "Lavos Prime Shoulder Guard", "Voruna
    // Armor") also have alwaysAvailable:true and no requirement, but are
    // NOT actually selectable/purchasable on their own - they're each
    // Warframe's own built-in default armor piece, only usable at all once
    // you own that specific Warframe (confirmed uniform excludeFromMarket:
    // true + platinumCost:1000 shape, and the audit caught this exact case
    // live: "Lavos Prime Shoulder Guard... that wording is not credible for
    // a Prime-exclusive item"). The Warframe's real name is derived from
    // displayName itself (already dict-resolved, so no internal-codename
    // risk - confirmed one WarframeDefaults entry's path segment uses the
    // codename "Werewolf" for Voruna, which is why this doesn't parse the
    // path) by stripping the item's own known trailing suffix word.
    const warframeDefaultMatch = !requirementUniqueName
      && /\/Armor\/WarframeDefaults\//i.test(canonicalPath(dropIndexKey))
      && displayName?.match(/^(.+?) (Armor|Shoulder Guard)$/);
    if (warframeDefaultMatch) {
      return {
        sources: [{ type: 'non-drop', text: `Included with owning ${warframeDefaultMatch[1]}.`, source: 'DE export' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    if (!requirementUniqueName) {
      return {
        sources: [{ type: 'non-drop', text: 'Available directly in the in-game customization menu.', source: 'DE export' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
  }

  const tennoGen = wikiTennoGenIndex?.get(displayLower);
  if (tennoGen) {
    const price = tennoGen.pcPrice || tennoGen.consolePrice;
    const priceText = price ? ` for ${price}` : '';
    return {
      sources: [{ type: 'non-drop', text: `TennoGen skin - purchased via Steam Workshop/console store${priceText}.`, source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const wikiResearch = wikiResearchIndex?.get(displayLower);
  if (wikiResearch) {
    return {
      sources: [{ type: 'non-drop', text: formatWikiResearch(wikiResearch), source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const wikiResource = wikiResourceIndex?.get(displayLower) || bundledWikiResourceIndex.get(displayLower);
  if (wikiResource?.location) {
    const kind = [wikiResource.rarity, wikiResource.type].filter(Boolean).join(' ');
    return {
      sources: [{ type: 'non-drop', text: `Found at ${wikiResource.location}${kind ? ` (${kind}).` : '.'}`, source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const wikiBlueprint = wikiBlueprintIndex?.get(displayLower);
  if (wikiBlueprint) {
    return {
      sources: [{ type: 'non-drop', text: formatWikiBlueprint(wikiBlueprint), source: 'Warframe Wiki' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // This is a verified DE vendor relationship, but it is intentionally later
  // than the more specific resource/blueprint records above so adding the
  // vendor export cannot replace a concrete location already known for an
  // item such as Ignia or Maphica.
  const exportVendorRoutes = (exportVendorIndex?.get(canonicalPath(dropIndexKey)) || [])
    .filter((route) => !route.viaBundle);
  if (exportVendorRoutes.length) {
    return {
      sources: exportVendorRoutes.map((route) => ({ type: 'non-drop', ...route })),
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  const glyph = glyphSupplementIndex?.get(canonicalPath(dropIndexKey));
  if (glyph) {
    const details = [];
    // A promo code is a universal, freely-redeemable route (per the wiki's
    // own "Creator Glyphs" section) - when one exists it fully supersedes
    // the raw markdown, which is just the creator's own promotional blurb
    // for personal-distribution glyphs and previously got dumped alongside
    // the code as unrendered bullet syntax regardless (GitHub issue #109).
    if (glyph.promo_code) {
      details.push(`Redeem promo code ${glyph.promo_code} in the in-game Market, or via warframe.com/promocode?code=${glyph.promo_code}.`);
    } else if (glyph.markdown) {
      // No documented universal code - this is genuinely personal-creator
      // distribution, not a fixable data gap. Strip markdown syntax (list
      // bullets, link brackets, strikethrough) instead of rendering it as
      // literal asterisks/tildes, and frame it honestly as a personal perk.
      const cleaned = glyph.markdown
        .replace(/~~/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)(\{:[^}]*\})?/g, '$1')
        .split('\n')
        .map((line) => line.replace(/^\s*[*-]\s*/, '').trim())
        .filter(Boolean)
        .join('; ');
      if (cleaned) details.push(`No universal promo code documented; distributed personally by the creator (${cleaned}).`);
    }
    if (glyph.twitch) details.push(`Twitch: ${glyph.twitch}`);
    if (glyph.youtube) details.push(`YouTube: ${glyph.youtube}`);
    if (glyph.twitter) details.push(`Twitter: ${glyph.twitter}`);
    if (glyph.discord) details.push(`Discord: ${glyph.discord}`);
    if (glyph['other-site']) details.push(`More information: ${glyph['other-site']}`);
    return {
      sources: [{ type: 'non-drop', text: details.length ? `Creator Glyph. ${details.join(' ')}` : 'Creator Glyph. See the linked creator source for availability.', source: 'browse.wf' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // A direct export component relationship is concrete evidence only when
  // the parent itself resolves to a concrete acquisition route. Resolve the
  // parent with component propagation disabled to avoid circular inheritance.
  const component = exportComponentIndex?.get(canonicalPath(dropIndexKey));
  if (component) {
    const parentInfo = getAcquisitionInfo(
      component.parentUniqueName,
      component.parentDisplayName,
      dropIndex,
      overridesData,
      recipeResultIndex,
      marketIndex,
      bundleIndex,
      syndicateIndex,
      wikiSigilIndex,
      wikiVendorIndex,
      wikiTennoGenIndex,
      wikiBaroIndex,
      exportVendorIndex,
      alwaysAvailableIndex,
      glyphSupplementIndex,
      wikiBlueprintIndex,
      wikiResearchIndex,
      relicStateIndex,
      wikiResourceIndex,
      wikiPageAcquisitionIndex,
      wikiAcquisitionStatusIndex,
      exaltedWeaponIndex,
      undefined,
    );
    const parentSource = parentInfo.sources?.find((source) => source?.text && source.type !== 'status' && source.type !== 'unresearched'
      // TASK-148: the rank/price line appended for the parent's own favour is
      // about the parent offer, not this component item.
      && source.source !== 'DE ExportSyndicates favour');
    if (parentSource) {
      return {
        sources: [{
          type: 'non-drop',
          text: `Included with ${component.parentDisplayName}. ${parentSource.text}`,
          source: `DE export additionalItems relationship + ${parentSource.source || 'parent acquisition record'}`,
        }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
  }

  // Vendor offers reached only through a bundle's contents: used here, after
  // every other source has had its chance (see buildExportVendorIndex).
  const bundleVendorRoutes = (exportVendorIndex?.get(canonicalPath(dropIndexKey)) || [])
    .filter((route) => route.viaBundle);
  if (bundleVendorRoutes.length) {
    return {
      sources: bundleVendorRoutes.map((route) => ({ type: 'non-drop', ...route })),
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // Recipe/build details are a fallback when no concrete blueprint, vendor,
  // Market, bundle, drop, or component-parent route is available. Keep the
  // recipe on the result so the drawer can show costs, but do not let those
  // costs replace the actual acquisition route when one is known.
  if (recipe || isCraftable(dropIndexKey)) {
    return {
      sources: [{
        type: 'non-drop',
        source: 'DE export',
        text: recipe
          ? formatRecipeAcquisition(recipe)
          : 'Craftable in the Foundry; detailed recipe data is unavailable in the current export.',
      }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  if (marketPrice?.unpriced) {
    // A frame's own companion skin (e.g. Brysko's Laika) comes with the frame,
    // like Khora's Venari; it is not sold on its own. The frame name is the
    // path prefix (shortcut: DE codenames such as Werewolf=Voruna would show
    // the codename; none exist for companions yet).
    const frameCompanion = canonicalPath(dropIndexKey).match(/\/MoaPets\/([A-Z][a-z]+)HoundSkin$/);
    if (frameCompanion) {
      return {
        sources: [{ type: 'non-drop', text: 'Included with owning ' + frameCompanion[1] + " (the frame's own companion, in its default look).", source: 'DE export' }],
        recipe: recipe || null,
        wikiLink: getWikiLink(dropIndexKey, displayName),
      };
    }
    return {
      sources: [{ type: 'non-drop', text: 'Sold in the in-game Market (price not listed in DE export).', source: 'DE export' }],
      recipe: recipe || null,
      wikiLink: getWikiLink(dropIndexKey, displayName),
    };
  }

  // Only a real, specific export disposition is worth showing. Generic
  // "a wiki page exists but nothing structured was found" prose is banned:
  // it tells the player nothing and used to win over legitimate empty state.
  const wikiStatus = wikiAcquisitionStatusIndex?.get(canonicalPath(dropIndexKey));
  if (wikiStatus?.exportDisposition) {
    return {
      sources: [{ type: 'status', text: wikiStatus.exportDisposition, source: 'DE export status' }],
      recipe: recipe || null,
      wikiLink: wikiStatus.url
        ? { url: wikiStatus.url, isDirect: true }
        : getWikiLink(dropIndexKey, displayName),
    };
  }
  if (wikiStatus?.url) {
    return { sources: [], recipe: recipe || null, wikiLink: { url: wikiStatus.url, isDirect: true } };
  }

  return { sources: [], recipe: recipe || null, wikiLink: getWikiLink(dropIndexKey, displayName) };
}

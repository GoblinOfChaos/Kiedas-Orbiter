import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

const PRICE_CACHE_KEY = 'market_engine_prices';
const PRICE_TTL = 24 * 60 * 60 * 1000;
const ITEMS_CACHE_KEY = 'market_engine_items';
const ITEMS_TTL = 7 * 24 * 60 * 60 * 1000;

let cachedPriceMap = null;
let cachedItemMap = null;
let ensureInFlight = null

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function loadFromCache(key, ttl) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { data, timestamp } = JSON.parse(raw);
    if (Date.now() - timestamp > ttl) return null;
    return data;
  } catch { return null; }
}

function saveToCache(key, data) {
  localStorage.setItem(key, JSON.stringify({ data, timestamp: Date.now() }));
}

function loadPriceMap() {
  if (cachedPriceMap) return cachedPriceMap;
  const data = loadFromCache(PRICE_CACHE_KEY, PRICE_TTL);
  if (data) cachedPriceMap = new Map(data);
  return cachedPriceMap;
}

function loadItemMap() {
  if (cachedItemMap) return cachedItemMap;
  const data = loadFromCache(ITEMS_CACHE_KEY, ITEMS_TTL);
  if (data) cachedItemMap = new Map(data);
  return cachedItemMap;
}

async function fetchPriceHistory(dateStr) {
  const url = `https://relics.run/history/price_history_${dateStr}.json`;
  const response = await tauriFetch(url, { method: 'GET' });
  if (!response.ok) return null;
  return await response.json();
}

async function fetchItemMap() {
  const response = await tauriFetch('https://relics.run/history/item_data/items.json', { method: 'GET' });
  if (!response.ok) return null;
  const items = await response.json();
  const map = new Map();
  for (const item of items) {
    if (item.gameRef && item.i18n?.en?.name) {
      map.set(item.gameRef, { name: item.i18n.en.name, id: item.id, slug: item.slug });
    }
  }
  return map;
}

const PRICE_SOURCE_LABEL = '24-hour median';
const RANKS_KEY_SUFFIX = '\0ranks';

export function buildPriceMap(historyData, itemMap) {
  const priceMap = new Map();
  for (const [itemName, entries] of Object.entries(historyData)) {
    const sellEntries = entries.filter(e => e.order_type === 'sell' && e.median != null);
    if (sellEntries.length === 0) continue;

    const rankedEntries = sellEntries.filter(e => e.mod_rank != null);
    if (rankedEntries.length === 0) {
      priceMap.set(itemName, sellEntries[0].median);
    } else {
      const byRank = {};
      for (const e of rankedEntries) {
        const key = String(e.mod_rank);
        if (byRank[key] == null) byRank[key] = e.median;
      }
      const unranked = byRank['0'] ?? null;
      const maxRankNum = Math.max(...rankedEntries.map(e => e.mod_rank));
      const maxRank = maxRankNum > 0 ? (byRank[String(maxRankNum)] ?? null) : (sellEntries[0].median ?? null);
      const defaultPrice = maxRank ?? unranked ?? sellEntries[0].median;
      priceMap.set(itemName, defaultPrice);
      priceMap.set(`${itemName}${RANKS_KEY_SUFFIX}`, { unranked, maxRank, maxRankNum, byRank });
    }
  }
  if (itemMap) {
    for (const [gameRef, info] of itemMap) {
      const price = priceMap.get(info.name);
      if (price != null && price > 0) {
        priceMap.set(gameRef, price);
      }
      const rankInfo = priceMap.get(`${info.name}${RANKS_KEY_SUFFIX}`);
      if (rankInfo) {
        priceMap.set(`${gameRef}${RANKS_KEY_SUFFIX}`, rankInfo);
      }
    }
  }
  return priceMap;
}

async function ensurePriceMap() {
  if (cachedPriceMap) return cachedPriceMap;
  if (ensureInFlight) return ensureInFlight;
  ensureInFlight = _doEnsurePriceMap().finally(() => { ensureInFlight = null });
  return ensureInFlight;
}

async function _doEnsurePriceMap() {
  let priceMap = loadPriceMap();
  if (priceMap) return priceMap;

  let itemMap = loadItemMap();
  if (!itemMap) {
    try {
      itemMap = await fetchItemMap();
      if (itemMap) saveToCache(ITEMS_CACHE_KEY, [...itemMap.entries()]);
    } catch { itemMap = null; }
  }

  const today = getTodayStr();
  const dates = [today];
  for (let i = 1; i <= 3; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    dates.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`);
  }

  for (const dateStr of dates) {
    try {
      const data = await fetchPriceHistory(dateStr);
      if (data) {
        const mapData = buildPriceMap(data, itemMap);
        cachedPriceMap = mapData;
        saveToCache(PRICE_CACHE_KEY, [...mapData.entries()]);
        return mapData;
      }
    } catch {}
  }

  return new Map();
}

// Display names known to collide between a real tradeable item and an
// unrelated non-tradeable one (verified individually against wfcd-combined.json
// and the wiki - see docs/qa-checklist.md bug class #19). The bare-name
// fallback below only exists to cover a tradeable item whose gameRef mapping
// hasn't synced from relics.run yet; for these specific names it would
// instead attach the tradeable item's price to its non-tradeable namesake
// (e.g. the "Crash Course" Somachord track showing the Crash Course rifle
// mod's market price), so skip it for exactly these confirmed pairs.
const AMBIGUOUS_PRICE_NAMES = new Set(['Crash Course', 'Twitch']);

export function lookupPriceDetailsInMap(priceMap, uniqueName, name, rank = null) {
  if (!priceMap) return { price: 0, rankLabel: null, source: PRICE_SOURCE_LABEL };
  const un = uniqueName || "";
  const n = AMBIGUOUS_PRICE_NAMES.has(name) ? "" : (name || "");
  const candidates = [
    un,
    un.replace("Component", "Blueprint"),
    un.replace("Component", ""),
    un.replace("/StoreItems/", "/"),
    n,
    n ? `${n} Blueprint` : null,
    n ? `${n} Set` : null,
    n && n.includes("Neuroptics") ? n.replace("Neuroptics", "Helmet") + " Blueprint" : null,
    n && n.includes("Helmet") ? n.replace("Helmet", "Neuroptics") + " Blueprint" : null,
  ];
  for (const c of candidates) {
    if (c) {
      const defaultPrice = priceMap.get(c);
      if (defaultPrice != null && defaultPrice > 0) {
        const rankInfo = priceMap.get(`${c}${RANKS_KEY_SUFFIX}`);
        if (!rankInfo) {
          return { price: defaultPrice, rankLabel: null, source: PRICE_SOURCE_LABEL };
        }
        if (rank == null) {
          const price = rankInfo.maxRank ?? defaultPrice;
          return { price, rankLabel: 'max rank', source: PRICE_SOURCE_LABEL };
        }
        if (rank === 0) {
          if (rankInfo.unranked != null) {
            return { price: rankInfo.unranked, rankLabel: 'unranked', source: PRICE_SOURCE_LABEL };
          }
          return { price: rankInfo.maxRank ?? defaultPrice, rankLabel: 'max rank', source: PRICE_SOURCE_LABEL };
        }
        const exact = rankInfo.byRank?.[String(rank)];
        if (exact != null) {
          const isMax = rankInfo.maxRankNum != null && rank >= rankInfo.maxRankNum;
          return { price: exact, rankLabel: isMax ? 'max rank' : `rank ${rank}`, source: PRICE_SOURCE_LABEL };
        }
        if (rankInfo.maxRankNum != null && rank < rankInfo.maxRankNum && rankInfo.unranked != null) {
          return { price: rankInfo.unranked, rankLabel: 'unranked', source: PRICE_SOURCE_LABEL };
        }
        return { price: rankInfo.maxRank ?? defaultPrice, rankLabel: 'max rank', source: PRICE_SOURCE_LABEL };
      }
    }
  }
  return { price: 0, rankLabel: null, source: PRICE_SOURCE_LABEL };
}

export function lookupPriceInMap(priceMap, uniqueName, name, rank = null) {
  return lookupPriceDetailsInMap(priceMap, uniqueName, name, rank).price;
}

export async function getPricesBatch(items, onProgress) {
  const priceMap = await ensurePriceMap();
  const results = {};
  let done = 0;
  const total = items.filter(i => i.name && !/\bForma\b/.test(i.name)).length;

  for (const item of items) {
    if (item.name && /\bForma\b/.test(item.name)) {
      results[item.uniqueName] = 0;
      continue;
    }
    const details = lookupPriceDetailsInMap(priceMap, item.uniqueName, item.name, item.rank ?? null);
    if (results[item.uniqueName] == null) {
      results[item.uniqueName] = details.price;
      if (details.rankLabel) results[`${item.uniqueName}::label`] = details.rankLabel;
    }
    if (item.rank != null) {
      results[`${item.uniqueName}::r${item.rank}`] = details.price;
      if (details.rankLabel) results[`${item.uniqueName}::r${item.rank}::label`] = details.rankLabel;
    }
    if (onProgress) onProgress({ current: ++done, total, label: item.name });
    // lookupPriceInMap is a synchronous in-memory lookup, so with no yield
    // point this loop runs hundreds of items within a single JS tick - every
    // onProgress call above fires, but the browser never gets to paint
    // between them, so the progress counter jumps straight from 0 to done
    // with no visible intermediate frame. Yielding periodically lets it
    // actually render.
    if (done % 20 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { results, hadNetworkActivity: done > 0 };
}

export async function getPriceDetails(uniqueName, itemName, rank = null) {
  const priceMap = await ensurePriceMap();
  return lookupPriceDetailsInMap(priceMap, uniqueName, itemName, rank);
}

export async function getPrice(uniqueName, itemName, _ducatValue = 0, rank = null) {
  const priceMap = await ensurePriceMap();
  return lookupPriceInMap(priceMap, uniqueName, itemName, rank);
}

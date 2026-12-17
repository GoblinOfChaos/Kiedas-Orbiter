import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

globalThis.window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: true }) };
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const history = JSON.parse(
  fs.readFileSync(new URL('../fixtures/price_history_2026-11-20.json', import.meta.url), 'utf8')
);

// Collect at least 10 mods/arcanes that have both unranked (mod_rank === 0) and max-rank sell rows
// with different medians, plus at least 10 prime sets.
const rankedItems = [];
for (const [name, entries] of Object.entries(history)) {
  const sells = entries.filter((e) => e.order_type === 'sell' && e.median != null);
  const unranked = sells.find((e) => e.mod_rank === 0);
  const maxEntry = sells
    .filter((e) => e.mod_rank != null && e.mod_rank > 0)
    .sort((a, b) => b.mod_rank - a.mod_rank)[0];
  const firstSell = sells[0];
  if (unranked && maxEntry && firstSell && unranked.median !== maxEntry.median) {
    rankedItems.push({
      name,
      oldFirstRowPrice: firstSell.median,
      unrankedMedian: unranked.median,
      maxRank: maxEntry.mod_rank,
      maxRankMedian: maxEntry.median,
    });
  }
  if (rankedItems.length >= 15) break;
}

const primeSets = [];
for (const [name, entries] of Object.entries(history)) {
  if (!name.endsWith(' Prime Set')) continue;
  const firstSell = entries.find((e) => e.order_type === 'sell' && e.median != null);
  if (firstSell) {
    primeSets.push({ name, expectedMedian: firstSell.median });
  }
  if (primeSets.length >= 15) break;
}

test('fixture has at least 10 ranked mods/arcanes and 10 prime sets', () => {
  assert.ok(rankedItems.length >= 10, `expected >= 10 ranked items, got ${rankedItems.length}`);
  assert.ok(primeSets.length >= 10, `expected >= 10 prime sets, got ${primeSets.length}`);
});

test('buildPriceMap keeps both unranked and max-rank sell medians and falls back to max rank with label', async () => {
  const mod = await import('../../src/lib/marketEngine.js');
  assert.equal(typeof mod.buildPriceMap, 'function', 'buildPriceMap must be exported');
  assert.equal(typeof mod.lookupPriceInMap, 'function', 'lookupPriceInMap must be exported');
  assert.equal(typeof mod.lookupPriceDetailsInMap, 'function', 'lookupPriceDetailsInMap must be exported');

  const priceMap = mod.buildPriceMap(history, null);

  for (const item of rankedItems) {
    const unrankedPrice = mod.lookupPriceInMap(priceMap, '', item.name, 0);
    assert.equal(
      unrankedPrice,
      item.unrankedMedian,
      `${item.name} unranked should be ${item.unrankedMedian} (old first-row was ${item.oldFirstRowPrice}), got ${unrankedPrice}`
    );

    const maxPrice = mod.lookupPriceInMap(priceMap, '', item.name, item.maxRank);
    assert.equal(
      maxPrice,
      item.maxRankMedian,
      `${item.name} rank ${item.maxRank} should be ${item.maxRankMedian}, got ${maxPrice}`
    );

    const fallback = mod.lookupPriceDetailsInMap(priceMap, '', item.name, null);
    assert.equal(fallback.price, item.maxRankMedian, `${item.name} no-rank fallback should be max rank ${item.maxRankMedian}`);
    assert.equal(fallback.rankLabel, 'max rank', `${item.name} no-rank fallback must be marked "max rank"`);
    assert.equal(fallback.source, '24-hour median');
  }
});

test('prime sets without ranks give the exact same price as before', async () => {
  const mod = await import('../../src/lib/marketEngine.js');
  const priceMap = mod.buildPriceMap(history, null);

  for (const setItem of primeSets) {
    const price = mod.lookupPriceInMap(priceMap, '', setItem.name);
    assert.equal(price, setItem.expectedMedian, `${setItem.name} price changed from ${setItem.expectedMedian} to ${price}`);
    const details = mod.lookupPriceDetailsInMap(priceMap, '', setItem.name);
    assert.equal(details.rankLabel, null, `${setItem.name} should not have a rankLabel`);
    assert.equal(details.source, '24-hour median');
  }
});

test('UI screens and wfmCache have the required source and rank labels without changing medianPrice maths', () => {
  const dashboardSrc = fs.readFileSync(new URL('../../src/screens/Dashboard.jsx', import.meta.url), 'utf8');
  const inventorySrc = fs.readFileSync(new URL('../../src/screens/Inventory.jsx', import.meta.url), 'utf8');
  const modsSrc = fs.readFileSync(new URL('../../src/screens/Mods.jsx', import.meta.url), 'utf8');
  const modCardSrc = fs.readFileSync(new URL('../../src/components/ModCard.jsx', import.meta.url), 'utf8');
  const marketSrc = fs.readFileSync(new URL('../../src/screens/Market.jsx', import.meta.url), 'utf8');
  const wfmCacheSrc = fs.readFileSync(new URL('../../src/lib/wfmCache.js', import.meta.url), 'utf8');

  assert.match(dashboardSrc, /24-hour median/, 'Dashboard.jsx must label price source "24-hour median"');
  assert.match(inventorySrc, /24-hour median/, 'Inventory.jsx must label price source "24-hour median"');
  assert.match(modsSrc, /24-hour median/, 'Mods.jsx must label price source "24-hour median"');
  assert.match(modCardSrc, /24-hour median/, 'ModCard.jsx must label price source "24-hour median"');
  assert.match(modCardSrc, /max rank/, 'ModCard.jsx must support "max rank" tag');
  assert.match(marketSrc, /average of 5 cheapest live offers/, 'Market.jsx must label "average of 5 cheapest live offers"');

  // Verify wfmCache.js medianPrice maths is untouched (top 5 average)
  assert.match(wfmCacheSrc, /function medianPrice\(sells\)/);
  assert.match(wfmCacheSrc, /Math\.min\(5,\s*sells\.length\)/);
  assert.match(wfmCacheSrc, /Math\.round\(sum \/ count\)/);
});

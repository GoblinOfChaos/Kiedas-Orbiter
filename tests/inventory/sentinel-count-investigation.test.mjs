import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs';

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR;
const source = fs.readFileSync(new URL('../../src/screens/Mods.jsx', import.meta.url), 'utf8');
const filterBody = source.match(/const filtered = useMemo\(\(\) => \{([\s\S]*?)\n  \}, \[mods,/);
assert.ok(filterBody, 'Run the actual Mods screen filtering code, without opening the app');
const filterScreen = new Function('mods', 'selectedCategoryKey', 'ownershipFilter', 'maxRankOnly', 'hideConclave',
  'searchQuery', 'sortCriteria', 'sortDirection', 'modPrices', 'MOD_WIKI_TAGS', filterBody[1]);
const masterySource = fs.readFileSync(new URL('../../src/screens/Mastery.jsx', import.meta.url), 'utf8');
const masteryBody = masterySource.match(/const getStats = \(cat\) => \{([\s\S]*?)\n    \};/);
assert.ok(masteryBody);
const masteryStats = new Function('inventoryData', 'cat', masteryBody[1]);
const summarize = (items) => ({ total: items.length, owned: items.filter((item) => item.owned).length });

// This is an investigation, not a claim that a running screen showed these
// values. Do not freeze the player's changing inventory counts into assertions.
test('TASK-27: compare actual screen calculations with saved Sentinel mod ownership', {
  skip: !fs.existsSync(path.join(dataDir, 'user/inventory.json')) || !fs.existsSync(path.join(dataDir, 'export')),
}, async (t) => {
  const harness = await loadRealHarness({ dataDir, locale: 'en' });
  const { parseInventory } = await import('../../src/lib/inventoryParser.js');
  const { MOD_WIKI_TAGS } = await import('../../src/lib/modWikiTags.js');
  for (const filename of ['inventory.json', 'inventory_snapshot.json']) {
    const file = path.join(dataDir, 'user', filename);
    if (!fs.existsSync(file)) continue;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const enriched of [true, false]) {
      const exportsBundle = enriched ? harness.exportsBundle : { ...harness.exportsBundle, WI_Warframes: null };
      const parsed = parseInventory(raw, exportsBundle, harness.dict, 'en', null);
      const mods = (parsed.mods_catalog ?? parsed.mods ?? []).filter((mod) => !mod?._isSticker);
      assert.ok(mods.length > 0, 'The real-data check must not silently inspect an empty collection');
      const savedTypes = new Set([...(raw.Upgrades ?? []), ...(raw.RawUpgrades ?? [])].map((item) => item.ItemType));
      const ownedSentinelNames = new Set(mods.filter((mod) => mod.category === 'Sentinels' && mod.owned).map((mod) => mod.name));
      for (const mod of parsed.mods.filter((item) => item.category === 'Sentinels')) {
        assert.ok(ownedSentinelNames.has(mod.name), `${mod.unique_name} must not disappear from the owned catalog`);
      }
      const rows = [];
      for (const category of ['Sentinels', 'Robotic', 'Beasts']) {
        const categoryMods = mods.filter((mod) => mod.category === category);
        for (const mod of categoryMods.filter((item) => item.owned)) {
          assert.ok(savedTypes.has(mod.unique_name), `${mod.unique_name} must exist in the saved inventory`);
        }
        for (const ownership of ['all', 'owned', 'unowned']) {
          for (const maxRankOnly of [false, true]) {
            for (const hideConclave of [false, true]) {
              const actual = filterScreen(mods, category, ownership, maxRankOnly, hideConclave,
                '', 'name', 'asc', {}, MOD_WIKI_TAGS);
              const expected = categoryMods.filter((mod) =>
                (ownership === 'all' || (ownership === 'owned' ? mod.owned : !mod.owned)) &&
                (!maxRankOnly || mod.rank >= mod.max_rank) &&
                (!hideConclave || !mod.unique_name?.includes('/PvPMods/')));
              assert.deepEqual(new Set(actual.map((mod) => mod.unique_name)), new Set(expected.map((mod) => mod.unique_name)));
              rows.push({ category, ownership, maxRankOnly, hideConclave, ...summarize(actual) });
            }
          }
        }
      }
      const prefix = `${filename}, enrichment=${enriched}`;
      const counts = Object.fromEntries(['Sentinels', 'Robotic', 'Beasts'].map((category) =>
        [category, summarize(mods.filter((mod) => mod.category === category))]));
      const alternateCounts = Object.fromEntries(['sentinels', 'companion_weapons', 'robotics', 'companions'].map((category) => {
        const { mastered, total } = masteryStats(parsed, category);
        return [category, { mastered, total }];
      }));
      const byCompatibility = {};
      const byItemPath = {};
      for (const mod of mods.filter((item) => item.category === 'Sentinels')) {
        const key = mod.compatName || '(unspecified)';
        byCompatibility[key] ??= { total: 0, owned: 0 };
        byCompatibility[key].total++;
        byCompatibility[key].owned += Number(!!mod.owned);
        const itemPath = mod.unique_name.slice(0, mod.unique_name.lastIndexOf('/'));
        byItemPath[itemPath] ??= { total: 0, owned: 0 };
        byItemPath[itemPath].total++;
        byItemPath[itemPath].owned += Number(!!mod.owned);
      }
      t.diagnostic(JSON.stringify({ source: prefix, counts, alternateCounts, byCompatibility, byItemPath,
        matching13of31: rows.filter((row) => row.owned === 13 && row.total === 31),
        sentinelFilters: rows.filter((row) => row.category === 'Sentinels'),
        ownedOnlySentinelRecords: summarize(parsed.mods.filter((mod) => mod.category === 'Sentinels')),
      }));
    }
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_DATA_DIR, loadRealHarness } from '../../scripts/lib/real-data-harness.mjs';
import { getRelicCatalog, parseRelicName } from '../../src/lib/relicParser.js';
import { normalizeRelicEntry } from '../../src/lib/relicEntry.js';
import { parseInventory, relicNameFromPath } from '../../src/lib/inventoryParser.js';

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR;
const readExport = (file) => JSON.parse(fs.readFileSync(path.join(dataDir, 'export', file), 'utf8'));
const official = readExport('de/ExportRelicArcane_en.json').ExportRelicArcane
  .filter((entry) => entry.uniqueName.includes('CitrinePrime'));
const exportData = { ExportRelics: readExport('ExportRelics.json') };
const refinements = { Bronze: 'Intact', Silver: 'Exceptional', Gold: 'Flawless', Platinum: 'Radiant' };
const fourRelics = [
  ['T2VoidProjectionCitrinePrimeA', 'Meso C11'],
  ['T4VoidProjectionCitrinePrimeB', 'Axi C12'],
  ['T3VoidProjectionCitrinePrimeD', 'Neo C11'],
  ['T1VoidProjectionCitrinePrimeC', 'Lith S19'],
];

test('real DE export: all four Citrine reward relic names reach the pop-up message at every refinement', () => {
  for (const [leaf, expected] of fourRelics) {
    for (const [suffix, refinement] of Object.entries(refinements)) {
      const uniqueName = `/Lotus/Types/Game/Projections/${leaf}${suffix}`;
      const entry = official.find((row) => row.uniqueName === uniqueName);
      assert.equal(entry?.name, `${expected} Relic`, `official name for ${uniqueName}`);
      const parsed = parseRelicName(uniqueName, exportData);
      assert.equal(`${parsed.era} ${parsed.name}`, expected, uniqueName);
      assert.equal(parsed.refinement, refinement, uniqueName);
    }
  }
});

test('real DE export: every CitrinePrime internal name agrees across pop-up, catalog and owned relic names', async () => {
  assert.ok(official.length > 0, 'the official export must contain CitrinePrime relics');
  const { exportsBundle, dict } = await loadRealHarness({ dataDir, locale: 'en' });
  const catalog = getRelicCatalog(exportsBundle);
  const parsedInventory = parseInventory({
    MiscItems: official.map(({ uniqueName: ItemType }) => ({ ItemType, ItemCount: 1 })),
  }, exportsBundle, dict, 'en', null);

  for (const entry of official) {
    const { uniqueName } = entry;
    assert.equal(exportData.ExportRelics[uniqueName]?.name, entry.name, `saved export for ${uniqueName}`);
    const expected = entry.name.replace(/ Relic$/, '');
    const [era, code] = expected.split(' ');
    const parsed = parseRelicName(uniqueName, exportsBundle);
    assert.equal(`${parsed.era} ${parsed.name}`, expected, uniqueName);
    assert.ok(catalog.some((row) => row.key === expected), `catalog: ${expected}`);
    assert.equal(relicNameFromPath(uniqueName, exportsBundle.ExportRelics), `${entry.name} (${parsed.refinement})`);
    const owned = parsedInventory.relics.find((row) => row.name === entry.name);
    assert.ok(owned, `owned relic list: ${entry.name}`);
    assert.equal(owned.era, era);
    assert.equal(owned.code, code);
  }
});

test('relic messages accept both export layouts and StoreItems paths and retain the path-only fallback', () => {
  const entry = official.find((row) => row.uniqueName.endsWith('T2VoidProjectionCitrinePrimeABronze'));
  assert.ok(entry);
  for (const ExportRelics of [[entry], { [entry.uniqueName]: entry }]) {
    for (const uniqueName of [entry.uniqueName, entry.uniqueName.replace('/Lotus/', '/Lotus/StoreItems/')]) {
      assert.deepEqual(parseRelicName(uniqueName, { ExportRelics }), { era: 'Meso', name: 'C11', refinement: 'Intact' });
    }
  }
  assert.deepEqual(parseRelicName(entry.uniqueName), { era: 'Meso', name: 'CitrinePrimeA', refinement: 'Intact' });
  for (const [uniqueName, row] of Object.entries(exportData.ExportRelics)) {
    const normalized = normalizeRelicEntry(row, uniqueName);
    if (!normalized.era || !normalized.category) continue;
    const parsed = parseRelicName(uniqueName, exportData);
    assert.equal(parsed.era, normalized.era, uniqueName);
    assert.equal(parsed.name, normalized.category, uniqueName);
  }
});

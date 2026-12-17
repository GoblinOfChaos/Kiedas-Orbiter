import '../../scripts/lib/real-data-harness.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs';

const haveRealData = fs.existsSync(path.join(DEFAULT_DATA_DIR, 'export'));
const overrides = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'src-tauri/data/assets/data/acquisition_overrides.json'), 'utf8'),
);

function sourceRows(sources) {
  return (sources || []).flatMap((source) => (source?.sources ? sourceRows(source.sources) : [source]));
}

function findEntryByDisplayName(exportsBundle, dict, targetName) {
  for (const key of Object.keys(exportsBundle)) {
    if (!/^Export(Warframes|Weapons|Recipes|Resources|Sentinels|Gear|Misc|Customs|Upgrades)$/.test(key)) continue;
    const table = exportsBundle[key];
    const entries = Array.isArray(table) ? table.map((entry) => [entry.uniqueName, entry]) : Object.entries(table || {});
    for (const [uniqueName, entry] of entries) {
      if (!uniqueName || !entry) continue;
      const displayName = dict[entry.name || entry.displayName || ''] || entry.name || entry.displayName || '';
      if (displayName === targetName) return { uniqueName, name: displayName };
    }
  }
  return null;
}

test('TASK-153-H: shop/vendor/Nightwave rows have placeLabel and junk verified-route rows are dropped', { skip: !haveRealData ? 'PREVIEW_DATA_DIR real data is not available' : false }, async () => {
  const harness = await loadRealHarness({ locale: 'en' });
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js');
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js');
  const indexes = buildAllAcquisitionIndexes(harness.exportsBundle);
  const dropIndex = buildDropIndex(harness.exportsBundle);

  const getRows = (targetName) => {
    const entry = findEntryByDisplayName(harness.exportsBundle, harness.dict, targetName);
    assert.ok(entry, `Expected catalog entry for ${targetName}`);
    const result = getAcquisitionInfo(
      entry.uniqueName, entry.name, dropIndex, overrides,
      indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
      indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
      indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
      indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
      indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
      indexes.exaltedWeaponIndex, indexes.exportComponentIndex,
    );
    return sourceRows(result.sources);
  };

  const failures = [];

  // 1. Dax Lustratus Shoulder Plates
  const daxRows = getRows('Dax Lustratus Shoulder Plates');
  const daxPriceRow = daxRows.find((r) => /Price in the game's vendor list:/i.test(r?.text || ''));
  if (!daxPriceRow) {
    failures.push({ item: 'Dax Lustratus Shoulder Plates', reason: 'missing vendor price row' });
  } else if (!String(daxPriceRow.placeLabel || '').trim()) {
    failures.push({ item: 'Dax Lustratus Shoulder Plates', reason: 'empty placeLabel', text: daxPriceRow.text, placeLabel: daxPriceRow.placeLabel });
  }

  // 2. Protosomid Shoulder Guard
  const protoRows = getRows('Protosomid Shoulder Guard');
  const protoRow = protoRows.find((r) => /Sold by Operational Supply/i.test(r?.text || ''));
  if (!protoRow) {
    failures.push({ item: 'Protosomid Shoulder Guard', reason: 'missing Sold by Operational Supply row' });
  } else if (protoRow.placeLabel !== 'Operational Supply') {
    failures.push({ item: 'Protosomid Shoulder Guard', reason: 'unexpected placeLabel', text: protoRow.text, placeLabel: protoRow.placeLabel });
  }

  // 3. Red Veil Sigil
  const sigilRows = getRows('Red Veil Sigil');
  const sigilRow = sigilRows.find((r) => /Sold by Red Veil/i.test(r?.text || ''));
  if (!sigilRow) {
    failures.push({ item: 'Red Veil Sigil', reason: 'missing Sold by Red Veil row' });
  } else if (sigilRow.placeLabel !== 'Red Veil') {
    failures.push({ item: 'Red Veil Sigil', reason: 'unexpected placeLabel', text: sigilRow.text, placeLabel: sigilRow.placeLabel });
  }

  // 4. Orokin Catalyst
  const catalystRows = getRows('Orokin Catalyst');
  const catalystRow = catalystRows.find((r) => /Always available from the Nightwave shop/i.test(r?.text || ''));
  if (!catalystRow) {
    failures.push({ item: 'Orokin Catalyst', reason: 'missing Always available from the Nightwave shop row' });
  } else if (!String(catalystRow.placeLabel || '').trim()) {
    failures.push({ item: 'Orokin Catalyst', reason: 'empty placeLabel', text: catalystRow.text, placeLabel: catalystRow.placeLabel });
  }

  // 5. Sheev Blade
  const sheevRows = getRows('Sheev Blade');
  const junkRow = sheevRows.find((r) => String(r?.text || '').trim() === 'All components can be traded.');
  if (junkRow) {
    failures.push({ item: 'Sheev Blade', reason: 'leftover junk row present', text: junkRow.text, type: junkRow.type });
  }

  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)));
});

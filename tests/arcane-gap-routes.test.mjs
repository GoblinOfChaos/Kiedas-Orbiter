// TASK-59-ARCANES — prove four previously-missing DE drop routes on the item
// drawer. Modelled on tests/task38g-arcane-panel-lines.test.mjs (real saved
// data, DE drop tables enabled, assembleAcquisitionDrawer + getSourceLabel +
// formatChance). The expected places and chances are the DE rows printed in
// the task card; the diagnostic also re-checks those rows against the saved
// DE snapshot itself and records what the drawer shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs';

const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js');
const { buildDropIndex } = await import('../src/lib/dropsParser.js');
const { assembleAcquisitionDrawer, getSourceLabel, formatChance } = await import('../src/lib/acquisitionDrawerContract.js');
const { exportsBundle: exportData } = await loadRealHarness({ locale: 'en' });
const indexes = buildAllAcquisitionIndexes(exportData);
const { convertDeDropTables, DE_DROP_TABLES_ENABLED, normalizedDropRows } = await import('../src/lib/deDropTables/convert.js');
exportData.DEDropTables = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/export/combined_export_cache.json`)).DEDropTables;
const dropIndex = buildDropIndex(DE_DROP_TABLES_ENABLED && exportData.DEDropTables ? { ...exportData, DropsAll: convertDeDropTables(exportData.DEDropTables, exportData.DropsAll) } : exportData);

// [display label fragment, chance as DE prints it (fraction), optional rotation]
const items = [
  {
    name: 'Arcane Ice',
    uniqueName: '/Lotus/Upgrades/CosmeticEnhancers/Defensive/FireProcResist',
    expects: [
      ['Eidolon Teralyst', 0.1495, null],
      ['Eidolon Teralyst (Special)', 0.1205, null],
      ['Vesper Strait', 0.1034, null],
      ['The Descendia', 0.037, null],
    ],
  },
  {
    name: 'Arcane Momentum',
    uniqueName: '/Lotus/Upgrades/CosmeticEnhancers/Offensive/GolemArcaneSniperSpeedOnCrit',
    expects: [
      ['Eidolon Teralyst', 0.1495, null],
      ['Eidolon Teralyst (Special)', 0.1205, null],
      ['Vesper Strait', 0.1034, null],
      ['The Descendia', 0.037, null],
    ],
  },
  {
    name: 'Arcane Eruption',
    uniqueName: '/Lotus/Upgrades/CosmeticEnhancers/Utility/RadialKnockdownOnEnergyPickup',
    expects: [
      ['Eidolon Gantulyst', 0.102, null],
      ['Eidolon Gantulyst (Special)', 0.0925, null],
      ['Khufu Envoy', 0.0667, null],
      ['The Descendia', 0.037, null],
    ],
  },
  {
    name: 'Arcane Blade Charger',
    uniqueName: '/Lotus/Upgrades/CosmeticEnhancers/Offensive/MeleeDmgOnRifleKill',
    // DE prints two 5% Arbitrations entries; the saved legacy DropsAll labels
    // them Rotation B and Rotation C, and the catalogue shows them so.
    expects: [
      ['Arbitrations', 0.05, 'B'],
      ['Arbitrations', 0.05, 'C'],
    ],
  },
];

const drawerFor = (item) => {
  const info = getAcquisitionInfo(item.uniqueName, item.name, dropIndex, exportData.AcquisitionOverrides, indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex, indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex, indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex, indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex, indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex, indexes.exaltedWeaponIndex, indexes.exportComponentIndex);
  const drawer = assembleAcquisitionDrawer({ uniqueName: item.uniqueName, displayName: item.name, info }, { exportData });
  const lines = drawer.displaySources.map((s) => getSourceLabel(s) + (Number.isFinite(s.chance) ? ' — ' + formatChance(s.chance) : ''));
  return { info, drawer, lines };
};

// Also dumped at module level so it survives assertion failures.
const diagnostic = {};
const deRows = normalizedDropRows(exportData.DEDropTables);
const bareName = (value) => String(value || '').replace(/^\d+X\s+/i, '');
for (const item of items) {
  const rawDrops = deRows.filter((row) => bareName(row.item) === item.name).map((row) => ({ section: row.section, place: row.source, rotation: row.rotation, chance: row.chance }));
  const { info, drawer, lines } = drawerFor(item);
  diagnostic[item.name] = {
    deRows: rawDrops.slice(0, 30),
    deRowCount: rawDrops.length,
    indexed: dropIndex[item.uniqueName]
      ? dropIndex[item.uniqueName].slice(0, 20).map((s) => ({ type: s.type, location: s.location || s.objectiveName || s.nodeName, rotation: s.rotation, chance: s.chance, source: s.source }))
      : null,
    indexedCount: dropIndex[item.uniqueName]?.length || 0,
    sources: (info?.sources || []).map((s) => ({ type: s.type, text: s.text, location: s.location, chance: s.chance, source: s.source })).slice(0, 40),
    lines,
  };
  test(item.name + ': the card places with their DE chances appear on the drawer', () => {
    const problems = [];
    for (const [place, chance, rotation] of item.expects) {
      const matching = drawer.displaySources.filter((s) => {
        const label = getSourceLabel(s);
        const rotationOk = rotation
          ? (s.rotation === rotation || new RegExp('rotation ' + rotation + '\\b', 'i').test(label))
          : true;
        return new RegExp(place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(label)
          && Math.abs((Number.isFinite(s.chance) ? s.chance : -1) - chance) < 1e-9
          && rotationOk;
      });
      if (matching.length === 0) problems.push({ name: item.name, place, chance, rotation });
      // Each card place must appear as ONE drawer row (no repeated lines for
      // the same place and chance).
      if (matching.length > 1) problems.push({ name: item.name, place, chance, matching: matching.length });
    }
    assert.equal(problems.length, 0, 'first problems: ' + JSON.stringify(problems.slice(0, 5)) + ' | drawer lines: ' + JSON.stringify(lines.slice(0, 5)));
  });
  test(item.name + ': rows with a chance actually reach the drawer', () => {
    // Same order rule as task38g: highest chance first throughout the drawer.
    let last = Infinity;
    const orderProblems = [];
    for (const s of drawer.displaySources) {
      const chance = Number.isFinite(s.chance) ? s.chance : -1;
      if (chance > last) orderProblems.push(getSourceLabel(s));
      last = chance;
    }
    assert.equal(orderProblems.length, 0, 'out of order, first 5: ' + JSON.stringify(orderProblems.slice(0, 5)));
    const chanceRows = drawer.displaySources.filter((s) => Number.isFinite(s.chance));
    const distinctPlaces = new Set(item.expects.map(([place]) => place));
    assert.ok(chanceRows.length >= distinctPlaces.size, item.name + ': only ' + chanceRows.length + ' rows with a chance on the drawer, need at least ' + distinctPlaces.size + ' (lines: ' + JSON.stringify(lines.slice(0, 5)) + ')');
  });
}

test('card numbers re-check against the saved DE snapshot and legacy DropsAll', () => {
  const legacy = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/export/DropsAll.json`, 'utf8'));
  const legacyRows = [];
  for (const [place, row] of Object.entries(legacy.missionRewards || {})) {
    for (const [sub, tbl] of Object.entries(row)) {
      if (!tbl || !Array.isArray(tbl.rewards)) continue;
      for (const r of tbl.rewards.filter((r) => typeof r.itemName === 'string' && items.some((i) => i.name === r.itemName))) {
        legacyRows.push({ name: r.itemName, place, sub, rotation: r.rotation || null, chance: r.chance });
      }
    }
  }
  for (const tbl of legacy.transientRewards || []) {
    for (const r of (tbl.rewards || []).filter((r) => typeof r.itemName === 'string' && items.some((i) => i.name === r.itemName))) {
      legacyRows.push({ name: r.itemName, place: tbl.objectiveName, rotation: r.rotation || null, chance: r.chance });
    }
  }
  diagnostic.legacyDropsAllRows = legacyRows;
  diagnostic.descendiaSnapshotRows = deRows.filter((row) => /Descendia/i.test(row.source || '')).slice(0, 20);
  diagnostic.iceNameRows = deRows.filter((row) => /Ice/i.test(row.item || '')).slice(0, 20);
  fs.writeFileSync('tests/arcane-gap-routes-diagnostics.json', JSON.stringify(diagnostic, null, 2));
  const spot = {
    'Arcane Ice': [['Eidolon Teralyst', 0.1495], ['Vesper Strait', 0.1034], ['Descendia', 0.037]],
    'Arcane Momentum': [['Eidolon Teralyst', 0.1495], ['Vesper Strait', 0.1034], ['Descendia', 0.037]],
    'Arcane Eruption': [['Eidolon Gantulyst', 0.102], ['Khufu Envoy', 0.0667], ['Descendia', 0.037]],
    'Arcane Blade Charger': [['Arbitrations', 0.05]],
  };
  const problems = [];
  for (const [name, checks] of Object.entries(spot)) {
    for (const [place, chance] of checks) {
      const raw = deRows.find((row) => bareName(row.item) === name && new RegExp(place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(row.source || '') && Math.abs((row.chance || 0) - chance) < 1e-9)
        || legacyRows.find((row) => row.name === name && new RegExp(place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(row.place || '') && Math.abs((row.chance || 0) / 100 - chance) < 1e-9);
      if (!raw) problems.push({ name, place, chance });
    }
  }
  // Arbitrations: DE's printed table has no rotation letter, but legacy
  // DropsAll labels the two 5% entries Rotation B and Rotation C (the card).
  const arbiters = legacyRows.filter((r) => r.name === 'Arcane Blade Charger' && /Arbitration/i.test(r.place));
  assert.equal(arbiters.filter((r) => r.rotation === 'B' && Math.abs(r.chance - 5) < 1e-9).length, 1, 'legacy arbitrations rot B: ' + JSON.stringify(arbiters.slice(0, 5)));
  assert.equal(arbiters.filter((r) => r.rotation === 'C' && Math.abs(r.chance - 5) < 1e-9).length, 1, 'legacy arbitrations rot C: ' + JSON.stringify(arbiters.slice(0, 5)));
  assert.equal(problems.length, 0, 'DE snapshot does not confirm, first 5: ' + JSON.stringify(problems.slice(0, 5)));
  fs.writeFileSync('tests/arcane-gap-routes-diagnostics.json', JSON.stringify(diagnostic, null, 2));
});

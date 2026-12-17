import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs';
const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js');
const { buildDropIndex } = await import('../src/lib/dropsParser.js');
const { assembleAcquisitionDrawer, getSourceLabel, formatChance } = await import('../src/lib/acquisitionDrawerContract.js');
const { exportsBundle: exportData } = await loadRealHarness({ locale: 'en' });
const indexes = buildAllAcquisitionIndexes(exportData);
const { convertDeDropTables, DE_DROP_TABLES_ENABLED } = await import('../src/lib/deDropTables/convert.js');
exportData.DEDropTables = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/export/combined_export_cache.json`)).DEDropTables;
const dropIndex = buildDropIndex(DE_DROP_TABLES_ENABLED && exportData.DEDropTables ? {...exportData, DropsAll:convertDeDropTables(exportData.DEDropTables, exportData.DropsAll)} : exportData);
const measured = JSON.parse(fs.readFileSync('tests/t38-comparison.json')).results;
const names = ['Arcane Steadfast', 'Arcane Double Back', 'Secondary Encumber', 'Arcane Persistence', 'Secondary Fortifier', 'Zid-an Haras'];
const panels = [];
for (const name of names) {
 const row = measured.find(r => r.name.toLowerCase() === name.toLowerCase() && !/Listener/.test(r.uniqueName));
 const i = indexes;
 const info = getAcquisitionInfo(row.uniqueName, name, dropIndex, exportData.AcquisitionOverrides, i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex, i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex, i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex, i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex, i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex, i.exaltedWeaponIndex, i.exportComponentIndex);
 const drawer = assembleAcquisitionDrawer({uniqueName: row.uniqueName, displayName: name, info}, {exportData});
 const lines = drawer.displaySources.map(s => getSourceLabel(s) + (Number.isFinite(s.chance) ? ' — ' + formatChance(s.chance) : ''));
 panels.push({name, sources: info.sources, indexed: dropIndex[row.uniqueName], lines});
 test(name + ': all places appear once with highest percentages first', () => {
  const labels = lines.join('\n');
  assert.ok(!(/Deepmines Bounties/.test(labels) && /Nokko: Critter Liberation/.test(labels)), 'DE and wiki names repeat the same bounty');
  if (names.slice(0,3).includes(name)) assert.equal(lines.filter(l => /Tyana Pass/.test(l) && /5\.3%/.test(l)).length, 1);
  if (name === 'Zid-an Haras') assert.equal(drawer.displaySources.filter(s => /Perita|Recall:/.test(getSourceLabel(s)) && s.chance === 0.2).length, 1, 'same Perita mission repeated');
  if (['Secondary Encumber','Secondary Fortifier'].includes(name)) {
   for (const steel of [false,true]) for (const rotation of ['B','C']) {
    const matches = drawer.displaySources.filter(s => /Nokko: Critter Liberation/.test(getSourceLabel(s)) && /Steel Path/.test(getSourceLabel(s)) === steel && s.rotation === rotation);
    assert.equal(matches.length, 1, `${name}: critter ${steel} ${rotation}`);
   }
   assert.equal(drawer.displaySources.filter(s => /^Nokko:/.test(getSourceLabel(s))).length, 12, 'retain all three distinct DE bounty objectives');
  }
  let last = Infinity;
  for (const s of drawer.displaySources) { const chance = Number.isFinite(s.chance) ? s.chance : -1; assert.ok(chance <= last); last = chance; }
 });
}
fs.writeFileSync('tests/task38g-panels.json', JSON.stringify(panels, null, 2));
test('DE names prove the shared mission identities', () => {
 const read = file => JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/export/${file}.json`));
 const regions = read('ExportRegions'), dict = read('dict'), rewards = read('ExportRewards'), drops = read('DropsAll');
 assert.equal(dict[regions.NokkoColony.name], 'Deepmines');
 const evidence = { deepmines: {key: regions.NokkoColony.name, name: dict[regions.NokkoColony.name]}, perita: [] };
 for (const name of ['Secondary Encumber', 'Secondary Fortifier']) {
  const item = measured.find(r => r.name === name);
  for (const steel of [false,true]) for (const rotation of ['B','C']) {
   const objective = 'Nokko: Critter Liberation Rewards' + (steel ? ' (Steel Path)' : '');
   const table = drops.transientRewards.find(r => r.objectiveName === objective);
   const chance = table.rewards.find(r => r.itemName === name && r.rotation === rotation).chance / 100;
   for (const suffix of ['A','B','C']) {
    const deck = '/Lotus/Types/Game/MissionDecks/NokkoColonyRewards/NokkoColonyRewards' + (steel ? (suffix === 'A' ? 'Steel' : 'Steel'+suffix) : suffix);
    const entry = rewards[deck][rotation === 'B' ? 1 : 2].find(r => r.type.replace('/StoreItems/','/') === item.uniqueName);
    assert.equal(entry.probability, chance, `${name}: ${deck} rotation ${rotation}`);
   }
  }
 }
 for (const node of ['SolNode250','SolNode251','SolNode252']) {
  assert.equal(dict[regions[node].missionName], 'The Perita Rebellion');
  assert.match(dict[regions[node].name], /^Recall:/);
  const item = measured.find(r => r.name.toLowerCase() === 'zid-an haras');
  const deck = regions[node].rewardManifests[0];
  const entry = rewards[deck][2].find(r => r.type.replace('/StoreItems/','/') === item.uniqueName);
  assert.equal(entry.probability, 0.2);
  evidence.perita.push({node, name:dict[regions[node].name], mission:dict[regions[node].missionName], deck, chance:entry.probability});
 }
 fs.writeFileSync('tests/task38g-de-identities.json',JSON.stringify(evidence,null,2));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
let getRewardInventoryContext, matchRewardText, fuzzyMatchReward, resolveRelicImage, attachRelicRewardImages, attachRelicSubcomponentImages, getRelicRewardCounts;
const results = [];
function check(name, run) {
  test(name, async () => {
    try { await run(); results.push({ name, result: 'pass' }); }
    catch (error) { results.push({ name, result: 'fail', error: error.message }); throw error; }
  });
}
test.after(() => fs.writeFileSync(new URL('./requiemRewardPayload.results.json', import.meta.url), JSON.stringify(results, null, 2)));

globalThis.window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: true }) };
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

// Execute the actual saved reward-reading callbacks without starting the app.
const source = fs.readFileSync(new URL('../../src/contexts/MonitoringContext.jsx', import.meta.url), 'utf8');
function handlerFor(event, dependencies) {
  const marker = source.indexOf(`subs.push(listen('${event}',`);
  assert.ok(marker >= 0, event);
  const start = source.indexOf(', ', marker) + 2;
  const end = source.indexOf('\n    }))', start);
  assert.ok(start > marker && end > start, `${event} callback found`);
  return new Function(...Object.keys(dependencies), `return (${source.slice(start, end)}\n})`)(...Object.values(dependencies));
}

const names = ['Fass', 'Jahu', 'Khra', 'Lohk', 'Netra', 'Ris', 'Vome', 'Xata'];
let harness, exportData, rawInventory, inventoryData, officialMods;
test.before(async () => {
  try {
  ({ getRewardInventoryContext, matchRewardText, fuzzyMatchReward } = await import('../../src/lib/relicParser.js'));
  ({ resolveRelicImage, attachRelicRewardImages, attachRelicSubcomponentImages } = await import('../../src/lib/relicOverlayData.js'));
  ({ getRelicRewardCounts } = await import('../../src/lib/relicRewardModel.js'));
  const dataDir = process.env.PREVIEW_DATA_DIR || `${os.homedir()}/.local/share/kiedas-orbiter-preview/data`;
  const read = (file) => JSON.parse(fs.readFileSync(`${dataDir}/${file}`, 'utf8'));
  const upgrades = read('export/ExportUpgrades.json');
  const resources = read('export/ExportResources.json');
  const dict = read('export/dict.json');
  const stock = Object.entries(resources).find(([, item]) => (dict[item.name] || item.name) === 'Braton Prime Stock');
  assert.ok(stock, 'ordinary reward exists in official resources');
  exportData = {
    ExportUpgrades: Object.fromEntries(Object.entries(upgrades).filter(([id]) => /\/Immortal\/|\/Grimoire\//.test(id))),
    ExportResources: { [stock[0]]: stock[1] },
    ExportRecipes: {},
    ExportManifest: read('export/de/ExportManifest.json'),
    dict,
  };
  const EI = {};
  const manifest = exportData.ExportManifest.Manifest || exportData.ExportManifest;
  for (const entry of manifest) {
    if (entry.textureLocation?.includes('!')) EI[entry.uniqueName] = `asset-cache://content.warframe.com/PublicExport${entry.textureLocation}`;
  }
  harness = { EI, nameToImage: {}, uniqueNameToName: {}, dict: exportData.dict };
  rawInventory = read('user/inventory.json');
  const { parseInventory } = await import('../../src/lib/inventoryParser.js');
  inventoryData = parseInventory(rawInventory, exportData, harness.dict, 'en');
  officialMods = names.map((name) => {
  const entry = Object.entries(exportData.ExportUpgrades).find(([id, item]) =>
    id.startsWith('/Lotus/Upgrades/Mods/Immortal/') && (harness.dict[item.name] || item.name) === name);
  assert.ok(entry, `${name} exists in the saved official mod export`);
  return { ...entry[1], uniqueName: entry[0], name };
  });
  } catch (error) { results.push({ name: 'test setup', result: 'fail', error: error.stack }); throw error; }
});

function setup(event, overrides = {}) {
  const emitted = [];
  const warnings = [];
  const prices = [];
  const dependencies = {
    exportData, inventoryData,
    EI: harness.EI, nameToImage: harness.nameToImage, uniqueNameToName: harness.uniqueNameToName,
    globalRewardPool: Object.entries(exportData.ExportResources).map(([uniqueName, item]) => ({ ...item, uniqueName, name: harness.dict[item.name] || item.name })),
    ocrActiveRef: { current: true }, ocrSessionRef: { current: 7 }, localeRef: { current: 'en' },
    fissureStateRef: { current: { squad_relics: [] } },
    getRewardInventoryContext, resolveRelicImage, attachRelicSubcomponentImages, matchRewardText, fuzzyMatchReward,
    attachRelicRewardImages, parseRelicName: () => ({}), getRelicRewards: () => officialMods,
    relicSoundPlayed: { current: true },
    getPrice: async (...args) => { prices.push(args); return 0; },
    invoke: async (command, args) => { emitted.push({ command, ...args }); },
    warn: (...args) => warnings.push(args),
    ...overrides,
  };
  return { run: handlerFor(event, dependencies), emitted, warnings, prices };
}

check('all eight Requiem scan results carry official IDs, descriptions, manifest art and real ownership', async () => {
  const context = setup('fissure-ocr-band');
  await context.run({ payload: { slot_results: names.map((name, index) => ({ slot: index + 1, text: `Requiem ${name}` })) } });
  assert.equal(context.emitted.length, 8);
  for (const [index, official] of officialMods.entries()) {
    const { event, payload } = context.emitted[index];
    assert.equal(event, 'overlay-update-ocr');
    assert.equal(payload.session_id, 7);
    assert.equal(payload.slot, index + 1);
    assert.equal(payload.confirmed_reward, official.name);
    assert.equal(payload.item.uniqueName, official.uniqueName);
    assert.equal(payload.item.isRequiem, true);
    assert.deepEqual(payload.item.description, official.description);
    assert.ok(payload.item.description?.length, `${official.name} has DE's description`);
    assert.match(payload.item.icon, /^asset-cache:\/\/content\.warframe\.com\/PublicExport.*!/);
    assert.equal(payload.item.icon, harness.EI[official.uniqueName]);
    // Use the same saved-inventory interpretation as the app. Its parser
    // deliberately avoids adding overlapping summary and individual records.
    const owned = inventoryData.mods.find((item) => item.unique_name === official.uniqueName)?.quantity ?? 0;
    assert.equal(getRelicRewardCounts(payload.item, payload.item.inventory).craftedCount, owned, official.name);
    assert.equal(context.prices[index][0], official.uniqueName);
  }
  assert.deepEqual(context.warnings, []);
});

check('unknown Requiem scan text stays unrecognized instead of inventing an item', async () => {
  const context = setup('fissure-ocr-band');
  await context.run({ payload: { slot_results: [{ slot: 2, text: 'Requiem Unknown' }] } });
  assert.deepEqual(context.emitted[0].payload, { slot: 2, unmatched: true, raw_text: 'Requiem Unknown', session_id: 7 });
  assert.deepEqual(context.prices, []);
});

check('missing pictures produce the requested warning for scanned, local and squad rewards', async () => {
  const missingImage = { resolveRelicImage: () => null };
  const scanned = setup('fissure-ocr-band', missingImage);
  await scanned.run({ payload: { slot_results: [{ slot: 1, text: 'Requiem Fass' }] } });
  const local = setup('fissure-reward-phase', missingImage);
  await local.run({ payload: { local_reward: officialMods[0].uniqueName, squad_size: 1 } });
  const squad = setup('fissure-relic-phase', {
    getRelicRewards: () => [officialMods[0]], EI: {}, nameToImage: {}, uniqueNameToName: {},
  });
  await squad.run({ payload: { squad_relics: [{ unique_name: 'test-relic' }], squad_size: 1 } });
  for (const context of [scanned, local, squad]) {
    assert.equal(context.warnings.length, 1);
    assert.equal(context.warnings[0][0], 'overlay.reward.no_icon');
    assert.equal(context.warnings[0][1].uniqueName, officialMods[0].uniqueName);
    assert.equal(context.emitted.length, 1, 'missing art does not discard the reward');
  }
});

check('ordinary rewards still use the existing matching and inventory checks', async () => {
  const context = setup('fissure-ocr-band');
  await context.run({ payload: { slot_results: [{ slot: 1, text: 'Braton Prime Stock' }] } });
  const payload = context.emitted[0].payload;
  assert.equal(payload.confirmed_reward, 'Braton Prime Stock');
  assert.ok(payload.item.uniqueName.startsWith('/Lotus/'));
  assert.equal(payload.item.isRequiem, undefined);
});

check('Requiem cards include the official description beside their existing name and Owned count', () => {
  const overlay = fs.readFileSync(new URL('../../src/components/overlays/RelicRewardOverlay.jsx', import.meta.url), 'utf8');
  const countCard = overlay.slice(overlay.indexOf('if (isCountLayout)'), overlay.indexOf('// Normal items'));
  assert.match(countCard, /item\.description/);
  assert.match(countCard, /\{displayName\}/);
  assert.match(countCard, /label="Owned"/);
});

// TASK-54: check the real Farming Targets view with saved official data.
// No app changes, network, desktop window, or writes to the owner's files.
import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, afterEach, test, expect } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

let PreviewFarmingView, UiContext, t, inventoryData, missions, namedSources;
let host, root;
const noop = () => {};
const exactSourceNames = ['Alad V', 'Rare Orokin Storage Container'];

beforeAll(async () => {
  // Settings subscribe when imported; provide the fake desktop first.
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  const { DATA, installFakeRust, realAnswers } = await import('./kit.jsx');
  installFakeRust({ answers: realAnswers() });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  Element.prototype.scrollIntoView ??= noop;

  const read = (relative) => JSON.parse(fs.readFileSync(path.join(DATA, 'data', relative), 'utf8'));
  const exports = read('export/combined_export_cache.json');
  const rawInventory = read('user/inventory.json');
  const { convertDeDropTables } = await import('../../src/lib/deDropTables/convert.js');
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js');
  const { parseInventory } = await import('../../src/lib/inventoryParser.js');
  const { buildFarmingTargetsScreenModel } = await import('../../src/lib/farmingTargets/screenModel.js');
  ({ PreviewFarmingView } = await import('../../src/screens/FarmingTargets.jsx'));
  ({ UiContext } = await import('../../src/contexts/UiContext.jsx'));
  const english = (await import('../../src/lib/i18n/en.json')).default.ui;
  t = (key, values = {}) => Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), english[key] ?? key);

  expect(exports.DEDropTables.sourceUrl).toMatch(/^https:\/\/(?:www\.)?warframe\.com\/droptables\/?$/);
  // Use DE's saved tables, never the third-party fallback in the cache.
  const exportData = { ...exports, DropsAll: convertDeDropTables(exports.DEDropTables) };
  const dropIndex = buildDropIndex(exportData);
  // Region-linked rewards give an independent planet for every tested node.
  // The named boss/container check below uses DE's separate drop-page rows.
  const missionIndex = buildDropIndex({ ...exportData, DropsAll: null });
  inventoryData = parseInventory(rawInventory, exportData, exportData.dict);
  expect(inventoryData.all.length, 'the real saved inventory must be read and understood').toBeGreaterThan(0);
  const name = (entry) => exports.dict[entry.name] ?? exports.dict[`/${entry.name}`] ?? entry.name;
  const target = ([uniqueName, entry], index) => ({
    id: `task54-${index}`, uniqueName, name: name(entry), quantity: 1,
    // Request another copy; ownership must not make this location check empty.
    countOwned: false,
  });

  // Choose real mods with many official mission rewards, rather than invent
  // locations or duplicating one location to reach the pagination threshold.
  const mods = Object.entries(exports.ExportUpgrades).map((entry) => ({
    entry,
    nodes: new Set((missionIndex[entry[0]] ?? []).filter((s) => s.type === 'mission').map((s) => s.nodeName)).size,
  })).sort((a, b) => b.nodes - a.nodes || a.entry[0].localeCompare(b.entry[0]));
  const targets = mods.slice(0, 12).map(({ entry }, index) => target(entry, index));
  const model = buildFarmingTargetsScreenModel({ targets, inventoryData, exportData, dropIndex: missionIndex, filters: { tab: 'missions' } });
  expect(model.ranked.length, 'saved official data must supply more than two pages').toBeGreaterThan(80);
  const regions = Object.values(exports.ExportRegions);
  // Independent expected planets: read the DE region records directly,
  // without calling the app's planet or grouping helpers.
  const expectedPlanets = new Map();
  for (const region of regions) {
    const node = name(region);
    const planet = exports.dict[region.systemName] ?? exports.dict[`/${region.systemName}`] ?? region.systemName;
    if (!expectedPlanets.has(node)) expectedPlanets.set(node, new Set());
    expectedPlanets.get(node).add(planet);
  }
  for (const row of model.ranked) {
    expect(expectedPlanets.get(row.place.name)?.has(row.place.planet), `DE planet for ${row.place.name}`).toBe(true);
    expect(row.place.planet).not.toMatch(/^\//);
  }
  missions = { targets, model: { ...model, ranked: model.ranked.slice(0, 81) } };

  const resources = ['Orokin Cell', 'Forma'].map((wanted, index) => {
    const entry = Object.entries(exports.ExportResources).find(([, record]) => name(record) === wanted);
    expect(entry, `${wanted} must exist in the saved DE catalog`).toBeTruthy();
    return target(entry, index);
  });
  const sourceModel = buildFarmingTargetsScreenModel({ targets: resources, inventoryData, exportData, dropIndex });
  const rows = exactSourceNames.map((wanted) => {
    const row = sourceModel.ranked.find((candidate) => candidate.place.name === wanted);
    expect(row, `${wanted} must come through the real saved drop tables`).toBeTruthy();
    return row;
  });
  expect(rows[0].place.type).toBe('enemy');
  expect(rows[1].place.level).toBe('cache');
  namedSources = { targets: resources, model: { ...sourceModel, ranked: rows } };
  console.log(`[TASK-54 data] inventory=${inventoryData.all.length}; official mission places=${model.ranked.length}; tested pages=81; exact sources=${exactSourceNames.join(' | ')}`);
});

afterEach(async () => {
  if (root) await React.act(async () => root.unmount());
  host?.remove();
  root = host = null;
  clearMocks();
});

async function draw({ targets, model }, group = false) {
  const props = {
    targets, model, reservations: [], t, selectedTarget: targets[0].id,
    setSelectedTarget: noop, tab: 'all', setTab: noop,
    minChanceOn: false, setMinChanceOn: noop, minChancePct: '5', setMinChancePct: noop,
    hideDone: false, setHideDone: noop, hideConclave: false, setHideConclave: noop,
    toggle: noop, onRemoveTarget: noop, onQuantityChange: noop, onTargetChange: noop, onReserve: noop,
  };
  function View() {
    const [groupPlanet, setGroupPlanet] = useState(group);
    return <UiContext.Provider value={{ t, ui: {}, locale: 'en', ready: true }}>
      <PreviewFarmingView {...props} groupPlanet={groupPlanet} setGroupPlanet={setGroupPlanet} />
    </UiContext.Provider>;
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => root.render(<View />));
}

const rows = () => [...host.querySelectorAll('[data-farming-place-row]')];
const titles = () => rows().map((row) => row.querySelector('strong').textContent);
const showMore = () => [...host.querySelectorAll('button')].find((button) => /^Show more \(\d+\)$/.test(button.textContent));
const click = async (element) => {
  expect(element, 'the requested control must exist').toBeTruthy();
  await React.act(async () => element.click());
};

test('ungrouped places display the DE planet beside every node name', async () => {
  await draw(missions);
  expect(rows()).toHaveLength(40);
  expect(titles()).toEqual(missions.model.ranked.slice(0, 40).map(({ place }) => `${place.planet} — ${place.name}`));
  console.log('[TASK-54 labels] ' + titles().slice(0, 4).join(' | '));
});

test('Show more starts after 40 places, adds 40, and disappears at the end', async () => {
  await draw(missions);
  expect(rows()).toHaveLength(40);
  expect(showMore()?.textContent).toBe('Show more (41)');
  await click(showMore());
  expect(rows()).toHaveLength(80);
  expect(titles()).toEqual(missions.model.ranked.slice(0, 80).map(({ place }) => `${place.planet} — ${place.name}`));
  expect(showMore()?.textContent).toBe('Show more (1)');
  await click(showMore());
  expect(rows()).toHaveLength(81);
  expect(titles()).toEqual(missions.model.ranked.map(({ place }) => `${place.planet} — ${place.name}`));
  expect(showMore()).toBeUndefined();
  console.log('[TASK-54 pages] 40 -> 80 -> 81; no duplicate or missing titles; final Show more absent.');
});

test('grouping combines each planet once and exposes the correct node names and counts', async () => {
  await draw(missions);
  const toggle = [...host.querySelectorAll('[role="switch"]')].find((button) => button.textContent.includes(t('farming_targets.group_planet')));
  await click(toggle);
  const expected = new Map();
  for (const { place } of missions.model.ranked.slice(0, 40)) {
    if (!expected.has(place.planet)) expected.set(place.planet, []);
    expected.get(place.planet).push(place.name);
  }
  expect(expected.size).toBeGreaterThan(1);
  expect([...expected.values()].some((members) => members.length > 1)).toBe(true);
  expect(titles()).toEqual([...expected.keys()]);
  for (const row of rows()) {
    const planet = row.querySelector('strong').textContent;
    const members = expected.get(planet);
    const details = row.querySelector('details');
    expect(details.querySelector('summary').textContent).toBe(`${members.length} nodes`);
    await click(details.querySelector('summary'));
    expect(details.open).toBe(true);
    expect([...details.querySelectorAll('strong')].map((node) => node.textContent)).toEqual(members);
  }
  expect(showMore()?.textContent).toBe('Show more (41)');
  console.log('[TASK-54 grouping] ' + JSON.stringify(Object.fromEntries([...expected].map(([planet, members]) => [planet, members.length]))));
});

test('boss and cache names remain readable when Group by planet is switched on', async () => {
  await draw(namedSources);
  expect(titles()).toEqual(exactSourceNames);
  expect(showMore()).toBeUndefined();
  expect(rows()[1].textContent).toContain('Cache source');
  const toggle = [...host.querySelectorAll('[role="switch"]')].find((button) => button.textContent.includes(t('farming_targets.group_planet')));
  await click(toggle);
  console.log('[TASK-54 grouped named sources] ' + rows().map((row) => row.textContent).join(' | '));
  // Generic kind badges do not tell a player which boss/container to seek.
  // Check the actual visible group contents, not a retained model field.
  for (const name of exactSourceNames) {
    expect.soft(rows().some((row) => row.textContent.includes(name)), `grouped places must retain the exact name ${name}`).toBe(true);
  }
});

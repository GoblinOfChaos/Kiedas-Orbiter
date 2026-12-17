// TASK-86: the owned-target inspector must keep its actual recipe requirements.
// Reads the owner's saved DE export and inventory; changes exist only in memory.
import fs from 'node:fs';
import path from 'node:path';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { test, expect, afterEach } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

let root, host;
afterEach(async () => {
  if (root) await React.act(async () => root.unmount());
  host?.remove();
  clearMocks();
});

const noop = () => {};
const click = async (element) => {
  expect(element, 'the requested control exists').toBeTruthy();
  await React.act(async () => element.click());
};

test('owned target shows full extra-copy requirements, owned marks, and the old counting switch', async () => {
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  const { DATA, installFakeRust, realAnswers } = await import('./kit.jsx');
  installFakeRust({ answers: realAnswers() });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const read = (relative) => JSON.parse(fs.readFileSync(path.join(DATA, 'data', relative), 'utf8'));
  const exportData = read('export/combined_export_cache.json');
  const raw = read('user/inventory.json');
  const { parseInventory } = await import('../../src/lib/inventoryParser.js');
  const { buildFarmingTargetsScreenModel } = await import('../../src/lib/farmingTargets/screenModel.js');
  const { createFarmingTarget } = await import('../../src/lib/farmingTargets/store.js');
  const { PreviewFarmingView } = await import('../../src/screens/FarmingTargets.jsx');
  const { UiContext } = await import('../../src/contexts/UiContext.jsx');
  const english = (await import('../../src/lib/i18n/en.json')).default.ui;
  const t = (key, values = {}) => Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), english[key] ?? key);
  const inventoryData = parseInventory(raw, exportData, exportData.dict, 'en');
  expect(inventoryData.all.length, 'saved inventory was read').toBeGreaterThan(0);

  // Choose an owned weapon with a saved blueprint, ordinary recipe parts,
  // and both enough stock for some parts and missing stock for others.
  // Expected quantities below come directly from the DE recipe and raw save,
  // independently of the app's requirement calculation.
  const weaponCounts = new Map();
  for (const section of ['LongGuns', 'Pistols', 'Melee']) {
    for (const item of raw[section] ?? []) weaponCounts.set(item.ItemType, (weaponCounts.get(item.ItemType) ?? 0) + 1);
  }
  const stock = new Map((raw.MiscItems ?? []).map((item) => [item.ItemType, item.ItemCount]));
  const blueprints = new Map((raw.Recipes ?? []).map((item) => [item.ItemType, item.ItemCount]));
  const chosen = Object.entries(exportData.ExportRecipes).find(([blueprint, recipe]) =>
    weaponCounts.has(recipe.resultType) && blueprints.get(blueprint) > 0 && recipe.num === 1
    && recipe.ingredients?.length > 1
    && new Set(recipe.ingredients.map((part) => part.ItemType)).size === recipe.ingredients.length
    && recipe.ingredients.every((part) => exportData.ExportResources[part.ItemType] && !/Component$/.test(part.ItemType) && part.ItemCount > 0)
    && recipe.ingredients.some((part) => (stock.get(part.ItemType) ?? 0) >= part.ItemCount * 2)
    && recipe.ingredients.some((part) => (stock.get(part.ItemType) ?? 0) < part.ItemCount));
  expect(Boolean(chosen), 'saved data supplies an owned weapon with both covered and missing requirements').toBe(true);
  const [blueprint, recipe] = chosen;
  const officialName = (key) => {
    const record = exportData.ExportWeapons[key] ?? exportData.ExportResources[key];
    const name = exportData.dict[record?.name] ?? exportData.dict[`/${record?.name}`] ?? record?.name;
    expect(typeof name === 'string' && !name.startsWith('/'), `official display name for ${key}`).toBe(true);
    return name;
  };
  const target = createFarmingTarget({ uniqueName: recipe.resultType, name: officialName(recipe.resultType) });
  expect(target.countOwned, 'new targets request additional copies by default').toBe(false);
  expect(inventoryData.all.some((item) => item.unique_name === target.uniqueName && (item.quantity ?? (item.owned ? 1 : 0)) > 0)).toBe(true);

  function View() {
    const [current, setCurrent] = useState(target);
    const model = useMemo(() => buildFarmingTargetsScreenModel({
      targets: [current], inventoryData, exportData, dropIndex: {},
      placeIndex: { byItem: new Map(), places: new Map() },
    }), [current]);
    return <UiContext.Provider value={{ t, ui: english, locale: 'en', ready: true }}>
      <PreviewFarmingView targets={[current]} model={model} reservations={[]} t={t}
        selectedTarget={current.id} setSelectedTarget={noop} tab="all" setTab={noop}
        minChanceOn={false} setMinChanceOn={noop} minChancePct="5" setMinChancePct={noop}
        hideDone={true} setHideDone={noop} hideConclave={false} setHideConclave={noop}
        groupPlanet={false} setGroupPlanet={noop} toggle={noop} onRemoveTarget={noop} onReserve={noop}
        onQuantityChange={(_, delta) => setCurrent((value) => ({ ...value, quantity: value.quantity + delta }))}
        onTargetChange={(_, change, value) => setCurrent((item) => change({ targets: [item] }, item.id, value).targets[0])} />
    </UiContext.Provider>;
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => root.render(<View />));
  const inspector = () => {
    const heading = [...host.querySelectorAll('h2')].find((element) => element.textContent === t('farming_targets.target_inspector'));
    expect(Boolean(heading), 'the actual target inspector exists').toBe(true);
    return heading.parentElement.nextElementSibling;
  };
  const checkRequirements = (copies) => {
    const panel = inspector();
    expect(panel.children.length, 'all official recipe parts remain visible, including covered parts').toBe(recipe.ingredients.length);
    for (const part of recipe.ingredients) {
      const name = officialName(part.ItemType);
      const required = part.ItemCount * copies;
      const owned = stock.get(part.ItemType) ?? 0;
      const needed = Math.max(0, required - owned);
      const row = [...panel.children].find((element) => [...element.querySelectorAll('span')].some((span) => span.textContent === name));
      expect(Boolean(row), `inspector contains ${name} for an already-owned target`).toBe(true);
      expect(row.textContent).toContain(t('farming_targets.inspector_required_owned', {
        required: required.toLocaleString(), owned: owned.toLocaleString(), needed: needed.toLocaleString(),
      }));
      expect(row.querySelector('[aria-hidden="true"]').textContent, `${name}: covered or missing mark`).toBe(needed ? '!' : '✓');
    }
  };
  checkRequirements(1);
  const checkbox = host.querySelector('input[type="checkbox"]');
  expect(checkbox?.checked).toBe(false);
  expect(checkbox.parentElement.textContent).toContain(t('farming_targets.count_owned'));
  await click(host.querySelector(`button[aria-label="${t('farming_targets.increase_quantity')}"]`));
  checkRequirements(2);
  await click(host.querySelector(`button[aria-label="${t('farming_targets.decrease_quantity')}"]`));
  await click(checkbox);
  expect(checkbox.checked, 'the old behavior can be enabled').toBe(true);
  expect(inspector().textContent).toBe(t('farming_targets.inspector_resolved'));
  await click(checkbox);
  expect(checkbox.checked).toBe(false);
  checkRequirements(1);
  console.log(`[TASK-86] target=${target.name}; owned copies=${weaponCounts.get(target.uniqueName)}; blueprint stock=${blueprints.get(blueprint)}; official recipe parts=${recipe.ingredients.length}; quantities=1,2; covered marks and counting switch checked.`);
});

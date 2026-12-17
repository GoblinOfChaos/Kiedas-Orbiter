import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_DATA_DIR, loadRealHarness } from '../../scripts/lib/real-data-harness.mjs';
import { parseInventory } from '../../src/lib/inventoryParser.js';
import { getAllRelicRewards, getRewardInventoryContext } from '../../src/lib/relicParser.js';
import { getRelicRewardCounts } from '../../src/lib/relicRewardModel.js';
import { readComponent } from '../helpers/relic-screen-harness.mjs';

globalThis.window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: true }) };
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR;
const english = JSON.parse(fs.readFileSync(new URL('../../src/lib/i18n/en.json', import.meta.url), 'utf8'));
const strings = Object.assign({}, ...Object.values(english).filter((entry) => entry && typeof entry === 'object'));
const t = (key, values = {}) => (strings[key] || key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? `{${name}}`);
const RewardSlot = readComponent('../../src/components/overlays/RelicRewardOverlay.jsx', 'RewardSlot', {
  ...React,
  useUi: () => ({ t }),
  getRelicRewardCounts,
  invoke: async () => null,
  convertFileSrc: (value) => value,
  ItemImage: () => null,
  Check: () => null,
});

function cardText(reward) {
  return renderToStaticMarkup(React.createElement(RewardSlot, { confirmed: reward }))
    .replace(/<[^>]+>/g, '');
}

function savedRewards() {
  const logsDir = path.join(dataDir, 'user/logs');
  return fs.readdirSync(logsDir).filter((file) => /^app-.*\.log$/.test(file)).sort().flatMap((file) => (
    fs.readFileSync(path.join(logsDir, file), 'utf8').split('\n').flatMap((line, index) => {
      const marker = '[RELAY EVENT] Event: overlay-update-ocr, Payload: ';
      if (!line.includes(marker)) return [];
      return [{ file, line: index + 1, reward: JSON.parse(line.split(marker)[1]) }];
    })
  ));
}

test('saved reward messages show their blueprint and owned counts on the actual card', () => {
  const rewards = savedRewards();
  assert.ok(rewards.length > 0, 'saved reward messages are required');
  let blueprintCards = 0;
  for (const { file, line, reward } of rewards) {
    const inv = reward.item.inventory;
    const text = cardText(reward);
    const evidence = `${file}:${line} ${reward.confirmed_reward}`;
    assert.ok(text.includes(`Owned:${inv.craftedCount}`), `${evidence}: owned count`);
    if (inv.blueprintCount > 0) {
      blueprintCards += 1;
      const expected = inv.blueprintCount > 1 ? `${inv.blueprintCount} BP` : 'BP';
      assert.ok(text.includes(expected), `${evidence}: blueprint copies`);
    }
    if (!inv.isForma && !inv.isResource && !reward.item.isRequiem) {
      assert.ok(text.includes(`BP:${inv.blueprintCount}`), `${evidence}: blueprint badge`);
    }
  }
  console.log(JSON.stringify({ savedRewardMessages: rewards.length, positiveBlueprintCards: blueprintCards,
    distinctNames: new Set(rewards.map(({ reward }) => reward.confirmed_reward)).size }));
});

test('current saved inventory agrees with reward quantities, including StoreItems paths', async () => {
  const { exportsBundle, dict } = await loadRealHarness({ dataDir, locale: 'en' });
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'));
  const inventory = parseInventory(raw, exportsBundle, dict, 'en', null);
  const canonical = (value) => value.replace('/StoreItems/', '/');
  // XPInfo records past mastery, including equipment no longer owned.
  const owned = (uniqueName) => Object.entries(raw).filter(([key]) => key !== 'XPInfo').flatMap(([, entries]) => entries).reduce((sum, entry) => (
    entry && typeof entry === 'object' && entry.ItemType === canonical(uniqueName)
      ? sum + (entry.ItemCount ?? 1) : sum
  ), 0);
  const pool = getAllRelicRewards(exportsBundle, 'en');
  const names = new Set(savedRewards().map(({ reward }) => reward.confirmed_reward));
  names.add('Euphona Prime Blueprint');
  let checked = 0;
  for (const name of names) {
    const item = pool.find((entry) => entry.name === name);
    assert.ok(item, `${name}: saved official reward exists`);
    const context = getRewardInventoryContext(item.uniqueName, inventory, exportsBundle, 'en');
    const storePath = canonical(item.uniqueName).replace('/Lotus/', '/Lotus/StoreItems/');
    const storeContext = getRewardInventoryContext(storePath, inventory, exportsBundle, 'en');
    assert.deepEqual(getRelicRewardCounts(item, storeContext), getRelicRewardCounts(item, context),
      `${name}: both item paths give identical counts`);
    assert.equal(storeContext.stock, context.stock, `${name}: both item paths give identical stock`);
    assert.equal(storeContext.isOwned, context.isOwned, `${name}: both item paths give identical ownership`);
    if (context.isForma) continue; // Forma's own saved-account handling has separate coverage.
    const recipe = exportsBundle.ExportRecipes[canonical(item.uniqueName)];
    assert.equal(context.stock, owned(item.uniqueName), `${name}: reward copies in saved inventory`);
    assert.equal(context.craftedCount, owned(recipe?.resultType || item.uniqueName), `${name}: completed-item copies`);
    if (recipe) assert.equal(context.blueprintCount, owned(item.uniqueName), `${name}: blueprint copies`);
    checked += 1;
  }
  console.log(JSON.stringify({ rewardsCheckedAgainstCurrentInventory: checked }));
});

test('Prime component blueprint and built copies stay separate in both the card and part circles', async () => {
  const { exportsBundle } = await loadRealHarness({ dataDir, locale: 'en' });
  const reward = getAllRelicRewards(exportsBundle, 'en').find((item) => item.name === 'Xaku Prime Neuroptics Blueprint');
  assert.ok(reward, 'the component blueprint comes from saved official data');
  const recipe = exportsBundle.ExportRecipes[reward.uniqueName];
  assert.ok(recipe?.resultType, 'the official recipe identifies the built component');
  // Deliberate account examples, not assertions about the owner's changing inventory.
  for (const [blueprints, built] of [[2, 0], [0, 3], [2, 3]]) {
    const inventory = { prime_parts: [{
      unique_name: recipe.resultType, name: 'Xaku Prime Neuroptics',
      quantity: blueprints, crafted: built, owned: blueprints > 0 || built > 0,
    }] };
    const context = getRewardInventoryContext(reward.uniqueName, inventory, exportsBundle, 'en');
    assert.equal(context.stock, blueprints);
    assert.equal(context.blueprintCount, blueprints);
    assert.equal(context.craftedCount, built);
    const circle = context.subcomponents.find((part) => part.isDroppedReward);
    assert.equal(circle?.have, built, 'part circle counts completed copies');
    assert.equal(circle?.bpCount, blueprints, 'part circle counts blueprint copies separately');
    const text = cardText({ confirmed_reward: reward.name, item: { ...reward, inventory: context } });
    assert.ok(text.includes(`BP:${blueprints}`));
    assert.ok(text.includes(`Owned:${built}`));
  }
});

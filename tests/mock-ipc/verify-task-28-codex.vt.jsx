// Hidden checks of the real reward pop-up. Saved game files are read only.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import { flush } from '../../src/lib/logging/logger.js';
import { DATA, installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

// Settings subscribes during the kit's imports, before the first test can install its answers.
vi.hoisted(async () => {
  const { mockWindows, mockIPC } = await import('@tauri-apps/api/mocks');
  mockWindows('main');
  mockIPC(() => null, { shouldMockEvents: true });
});

const readExport = (name) => JSON.parse(fs.readFileSync(path.join(DATA, 'data/export', name + '.json'), 'utf8'));
const relics = readExport('ExportRelics');
const rewards = readExport('ExportRewards');
const resources = readExport('ExportResources');
const dict = readExport('dict');
// Select distinct rewards from actual relic reward tables, rather than inventing items.
const items = [];
for (const relic of Object.values(relics)) {
  for (const reward of (rewards[relic.rewardManifest] || []).flat()) {
    const uniqueName = reward.type.replace('/StoreItems/', '/');
    const record = resources[uniqueName];
    const name = dict[record?.name] || record?.name;
    if (name && !name.startsWith('/Lotus/') && !items.some((item) => item.name === name)) {
      items.push({ ...record, uniqueName, name });
    }
    if (items.length === 4) break;
  }
  if (items.length === 4) break;
}

let screen;
afterEach(async () => {
  if (screen) await screen.close();
  screen = null;
  clearMocks();
  vi.restoreAllMocks();
});

async function mount(cached = null) {
  expect(items, 'four distinct rewards must come from the saved official exports').toHaveLength(4);
  const ipc = installFakeRust({ answers: realAnswers({ get_active_relic_session: () => cached }) });
  screen = await drawScreen(() => import('../../src/components/overlays/RelicRewardOverlay.jsx'), { settleMs: 400 });
  expect(ipc.count('get_active_relic_session')).toBe(1);
  expect(ipc.count('load_cached_inventory'), 'the shared screen kit must read the real saved inventory').toBeGreaterThan(0);
  return ipc;
}

const send = (event, payload) => React.act(async () => { await emit(event, payload); });
const ocr = (session_id, slot, item) => ({ session_id, slot, confirmed_reward: item.name, item });
async function start(session_id, squad_size = 2) {
  await send('scanner-relic-phase-start', { session_id, squad_size });
  await send('overlay-update-relics', { session_id, squad_size, squad_relics: [] });
}
function expectCards(item, count = 2) {
  const grid = screen.el.querySelector('[style*="grid-template-columns"]');
  expect(grid, 'the reward cards must be present').toBeTruthy();
  expect(grid.children).toHaveLength(count);
  for (const card of grid.children) expect(card.textContent).toContain(item.name);
}

test('a later mission keeps its cards and card count when old or future results arrive', async () => {
  await mount();
  const [old, current, currentLocal] = items;
  await start(101, 4);
  await send('overlay-update-ocr', ocr(101, 2, old));
  expect(screen.text()).toContain(old.name); // Positive control: real OCR messages are handled.

  await start(102);
  await send('overlay-update-ocr', ocr(102, 1, current));
  await send('overlay-update-ocr', ocr(102, 2, current));
  expectCards(current);
  expect(screen.text()).not.toContain(old.name);

  for (const session_id of [101, 103]) {
    await send('overlay-update-ocr', ocr(session_id, 2, old));
    expectCards(current);
    expect(screen.text()).not.toContain(old.name);

    await send('overlay-update-reward', { session_id, squad_size: 4, local_reward: old });
    expectCards(current);
    expect(screen.text()).not.toContain(old.name);

    await send('overlay-squad-size', { session_id, squad_size: 4 });
    expectCards(current);
  }

  // Matching messages still work: rejecting every message would fail these assertions.
  await send('overlay-update-reward', { session_id: 102, squad_size: 2, local_reward: currentLocal });
  const grid = screen.el.querySelector('[style*="grid-template-columns"]');
  expect(grid.children[0].textContent).toContain(currentLocal.name);
  expect(grid.children[1].textContent).toContain(current.name);
  await send('overlay-squad-size', { session_id: 102, squad_size: 3 });
  expect(grid.children).toHaveLength(3);
  expect(screen.errors).toEqual([]);
});

test('closing rejects late OCR during the closing delay and after the cards disappear', async () => {
  const ipc = await mount();
  const [old, current] = items;
  await start(201);
  await send('overlay-update-ocr', ocr(201, 1, current));
  await send('overlay-update-ocr', ocr(201, 2, current));
  expectCards(current);
  await React.act(async () => {
    await emit('fissure-reward-closed');
    await emit('overlay-update-ocr', ocr(201, 2, old));
    // Closing increments the screen number to 202. Even a matching message is rejected here.
    await emit('overlay-update-ocr', ocr(202, 2, old));
  });
  // These notes now go to the app log (not the console): send the log out, then read it.
  await flush();
  const logged = ipc.calls.filter((x) => x.cmd === 'structured_log_batch').flatMap((x) => x.args?.events || []);
  expect(logged.some((e) => e.event === 'relic.overlay.stale_ocr' && e.payload?.slot === 2)).toBe(true);
  expect(logged.some((e) => e.event === 'relic.overlay.discard_late_ocr' && e.payload?.slot === 2)).toBe(true);
  await wait(30);
  expect(screen.text()).toBe('');
  await send('overlay-update-ocr', ocr(201, 2, old));
  await send('overlay-update-reward', { session_id: 201, squad_size: 4, local_reward: old });
  await send('overlay-squad-size', { session_id: 201, squad_size: 4 });
  expect(screen.text()).toBe('');
  await start(203);
  await send('overlay-update-ocr', ocr(203, 1, current));
  await send('overlay-update-ocr', ocr(203, 2, current));
  expectCards(current);
  expect(screen.text()).not.toContain(old.name);
});

test.each(['newer screen', 'closed screen'])('a delayed saved session cannot replace a %s', async (scenario) => {
  let resolveCached;
  const pending = new Promise((resolve) => { resolveCached = resolve; });
  await mount(pending);
  const [old, current] = items;
  await start(301);
  await send('overlay-update-ocr', ocr(301, 1, current));
  await send('overlay-update-ocr', ocr(301, 2, current));
  expectCards(current);
  if (scenario === 'closed screen') {
    await send('fissure-reward-closed');
    await wait(30);
    expect(screen.text()).toBe('');
  }
  await React.act(async () => {
    resolveCached({ squad_relics: [], squad_size: 4, local_reward: old });
    await pending;
  });
  if (scenario === 'newer screen') expectCards(current);
  else expect(screen.text()).toBe('');
  expect(screen.text()).not.toContain(old.name);
});

test('a saved session is accepted when no newer mission or close message has arrived', async () => {
  const [saved] = items;
  await mount({ squad_relics: [], squad_size: 1, local_reward: saved });
  expectCards(saved, 1);
  expect(screen.errors).toEqual([]);
});

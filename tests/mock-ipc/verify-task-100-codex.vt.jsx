// TASK-100: check existing work savings; this is not installed-app timing.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import React, { useState } from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task-100-check' }));
mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');
const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
const { default: Relics } = await import('../../src/screens/Relics');
const { getRelicCatalog, getAllRelicRewards } = await import('../../src/lib/relicParser');
const fingerprint = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
afterEach(() => { clearMocks(); vi.unstubAllGlobals(); });

// Compare booleans, never whole catalogs: a failure must not print thousands of rows.
function requireReuse(exports) {
  const catalog = getRelicCatalog(exports, 'en');
  const rewards = getAllRelicRewards(exports, 'en');
  expect(catalog.length, 'real saved catalog must exercise several batches').toBeGreaterThan(24);
  expect(rewards.length, 'real saved reward pool must be nonempty').toBeGreaterThan(0);
  const start = performance.now();
  for (let visit = 0; visit < 3; visit++) {
    // Reproduce the runtime's unrelated export refresh without inventing game data.
    const copy = { ...exports, VaultTrader: exports.VaultTrader };
    expect(copy === exports).toBe(false);
    expect(getRelicCatalog(copy, 'en') === catalog, 'catalog must survive an unrelated export refresh').toBe(true);
    expect(getAllRelicRewards(copy, 'en') === rewards, 'reward pool must survive an unrelated export refresh').toBe(true);
  }
  return { catalog, rewards, repeatedLookupMs: performance.now() - start };
}

test('TASK-100: real saved Relics reuse prepared lists, create 12 initial cards, defer further cards, and cancel pending work when leaving', async () => {
  const inventoryPath = path.join(DATA, 'data/user/inventory.json');
  const inventoryBefore = fingerprint(inventoryPath);
  const observers = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { this.callback = callback; this.active = true; observers.push(this); }
    observe(node) { this.node = node; }
    disconnect() { this.active = false; }
  });
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', 'cursor-style': 'system' }),
  }) });
  let context;
  function NavigationCheck() {
    context = useMonitoring();
    const [showRelics, setShowRelics] = useState(true);
    return <>
      <button data-task-leave onClick={() => setShowRelics(false)}>Leave Relics</button>
      {context.inventoryData && context.exportData
        ? (showRelics ? <Relics /> : <p data-task-destination>Other screen</p>)
        : <p>Waiting for saved data</p>}
    </>;
  }
  const screen = await drawScreen(async () => ({ default: NavigationCheck }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && !screen.el.querySelector('[data-preview-relic-card]'); attempt++) await wait(500);
    expect(rust.count('load_cached_inventory'), 'read the owner inventory through the read-only kit').toBeGreaterThan(0);
    expect(rust.count('load_all_exports'), 'read the saved export bundle').toBeGreaterThan(0);
    expect(context.inventoryData?.relics?.length, 'owned relics must be included').toBeGreaterThan(0);
    const { catalog, rewards, repeatedLookupMs } = requireReuse(context.exportData);
    const cards = () => screen.el.querySelectorAll('[data-preview-relic-card]');
    const initialCards = cards().length;
    expect(initialCards, 'removing deferred card creation must fail this check').toBe(12);
    expect(screen.el.querySelectorAll('.relic-batch-placeholder').length, 'later batches must still be deferred after effects finish').toBeGreaterThan(0);
    expect(screen.el.querySelectorAll('[data-preview-relic-card] img[src]').length, 'first cards retain their picture addresses; pictures are not downloaded here').toBeGreaterThan(0);

    const nextBatch = observers.find((observer) => observer.active && observer.node?.querySelector('.relic-batch-placeholder'));
    expect(Boolean(nextBatch), 'a deferred batch must wait for scrolling').toBe(true);
    await React.act(async () => { nextBatch.callback([{ isIntersecting: true }]); });
    const addedCards = cards().length - initialCards;
    expect(addedCards).toBeGreaterThan(0);
    expect(addedCards).toBeLessThanOrEqual(12);

    const waiting = observers.filter((observer) => observer.active);
    expect(waiting.length).toBeGreaterThan(0);
    const leaveStart = performance.now();
    await React.act(async () => { screen.el.querySelector('[data-task-leave]').click(); });
    const simulatedLeaveMs = performance.now() - leaveStart;
    expect(Boolean(screen.el.querySelector('[data-task-destination]'))).toBe(true);
    expect(cards().length).toBe(0);
    expect(waiting.filter((observer) => observer.active).length, 'leaving cancels every waiting batch').toBe(0);
    // A late scrolling notice must not bring the old cards back.
    await React.act(async () => { waiting[0].callback([{ isIntersecting: true }]); });
    expect(cards().length).toBe(0);
    expect(fingerprint(inventoryPath) === inventoryBefore, 'owner inventory must remain unchanged').toBe(true);
    expect(screen.errors.length, 'no uncaught screen errors').toBe(0);
    console.log('[TASK-100 proof] ' + JSON.stringify({ catalog: catalog.length, rewardPool: rewards.length,
      ownedGroups: context.inventoryData.relics.length, initialCards, addedCards,
      cancelledBatches: waiting.length, repeatedLookupMs, simulatedLeaveMs,
      realAppUnderOneSecond: 'NOT PROVEN', onlinePicturesLoaded: 'NOT PROVEN' }));
  } finally { await screen.close(); }
});

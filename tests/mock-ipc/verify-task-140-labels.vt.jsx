// TASK-140: the Mods and Inventory (Arcanes) screens must show the price source and rank label.
// Prices come from the saved real relics.run price file (tests/fixtures), put in the app's own price memory
// so no network is used. Fake answers for everything on the Rust side; read-only.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task140labels' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers, wait, DATA } = await import('./kit.jsx');
const { buildPriceMap } = await import('../../src/lib/marketEngine.js');
afterEach(() => clearMocks());

function seedPrices() {
  const file = path.resolve(process.cwd(), '..', 'fixtures', 'price_history_2026-11-20.json');
  const history = JSON.parse(fs.readFileSync(file, 'utf8'));
  const map = buildPriceMap(history, null);
  localStorage.setItem('market_engine_prices', JSON.stringify({ data: [...map.entries()], timestamp: Date.now() }));
  return map;
}
const report = (label, root) => {
  const titles = [...root.querySelectorAll('[title^="24-hour median"]')].map((e) => e.getAttribute('title') + ' => ' + e.textContent.trim());
  console.log(`[TASK-140 ${label}] labelled prices on screen: ${titles.length}; first 8: ${JSON.stringify(titles.slice(0, 8))}`);
  return titles;
};

async function open(importer, settleMs) {
  const answers = realAnswers();
  const settings = answers.load_settings;
  installFakeRust({ answers: { ...answers, load_settings: () => ({ ...settings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }) } });
  return drawScreen(importer, { settleMs });
}

test('Mods screen shows the 24-hour median label and the rank on prices', async () => {
  seedPrices();
  // The Mods list only draws the cards that fit on screen; the fake window has no size, so give every box one.
  const sized = { width: 1200, height: 900, top: 0, left: 0, right: 1200, bottom: 900, x: 0, y: 0, toJSON() {} };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1200 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 900 });
  Element.prototype.getBoundingClientRect = () => sized;
  // Mark the mod-picture step as already done (the fake Rust side cannot extract pictures); cards then draw without art.
  // TASK-156: the app only trusts a saved picture folder that sits inside its data folder, so the fake one must too.
  localStorage.setItem('kronos_card_images_path', DATA + '/data/assets/nonexistent-card-images');
  localStorage.setItem('kronos_card_images_ready', '1');
  const s = await open(() => import('../../src/screens/Mods.jsx'), 6000);
  try {
    const titles = report('Mods', s.el);
    console.log('[TASK-140 Mods] text length ' + s.text().length + '; has Serration: ' + /Serration/.test(s.text()) + '; any p-price: ' + (s.text().match(/\d+p\b/g) || []).length + '; tail: ' + s.text().replace(/\s+/g, ' ').slice(-400));
    expect(titles.length, 'labelled prices on the Mods screen').toBeGreaterThan(0);
    expect(titles.some((t) => /max rank/.test(t)), 'at least one price says max rank').toBe(true);
  } finally { await s.close(); }
});

test('Inventory Arcanes tab shows the 24-hour median label', async () => {
  seedPrices();
  const s = await open(() => import('../../src/screens/Inventory.jsx'), 4000);
  try {
    const tab = [...s.el.querySelectorAll('button')].find((b) => /^arcanes$/i.test(b.textContent.trim()));
    expect(tab, 'Arcanes tab button').toBeTruthy();
    await React.act(async () => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    await wait(4000);
    const titles = report('Inventory Arcanes', s.el);
    expect(titles.length, 'labelled prices on the Arcanes tab').toBeGreaterThan(0);
  } finally { await s.close(); }
});
// Not covered here: the Dashboard wishlist window. Its button only appears when the Dashboard has flash-sale data, which the saved
// world file does not hold. The window uses the same price lookup (getPriceDetails) that the two tests above exercise.

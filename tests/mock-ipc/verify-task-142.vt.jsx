// TASK-142: the Inventory list must show each fish size (Goopolla Large/Medium/Small) as its own row with the saved count.
// Draws the real Inventory screen with the real saved inventory (fake Rust answers, read-only), then
// reads the number shown on each sculpture's card and compares it with the sum read from inventory.json.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task142' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());

const DATA = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data';
const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'user/inventory.json'), 'utf8'));

async function open() {
  const sized = { width: 1200, height: 900, top: 0, left: 0, right: 1200, bottom: 900, x: 0, y: 0, toJSON() {} };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1200 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 900 });
  Element.prototype.getBoundingClientRect = () => sized;
  const answers = realAnswers();
  const settings = answers.load_settings;
  installFakeRust({ answers: { ...answers, load_settings: () => ({ ...settings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }) } });
  return drawScreen(() => import('../../src/screens/Inventory.jsx'), { settleMs: 4000 });
}
const clickTab = async (s, re) => {
  const tab = [...s.el.querySelectorAll('button')].find((b) => re.test(b.textContent.trim()));
  if (!tab) return false;
  await React.act(async () => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await wait(3000);
  return true;
};
// Text of the smallest element that holds the sculpture's name, plus the closest card around it.
const cardText = (el, short) => {
  const hit = [...el.querySelectorAll('*')].filter((n) => n.children.length === 0 && n.textContent.includes(short));
  return hit.map((n) => (n.closest('[class*="card"], li, article') ?? n.parentElement?.parentElement ?? n).textContent.replace(/\s+/g, ' ').trim().slice(0, 160));
};


const SAVED = { Large: 'BothCommonFishBItemLarge', Medium: 'BothCommonFishBItemMedium', Small: 'BothCommonFishBItem' };
const count = (leaf) => (saved.MiscItems ?? []).filter((e) => e.ItemType.endsWith('/' + leaf)).reduce((a, e) => a + (e.ItemCount ?? 1), 0);

test('Inventory list shows Goopolla Large, Medium and Small as three rows with the saved counts', async () => {
  const s = await open();
  try {
    await clickTab(s, /^all$/i);
    const box = [...document.querySelectorAll('input')].find((i) => /search/i.test(i.placeholder));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    await React.act(async () => { setter.call(box, 'Goopolla'); box.dispatchEvent(new Event('input', { bubbles: true })); });
    await wait(3000);
    const list = s.text().replace(/\s+/g, ' ');
    const rows = [];
    for (const [size, leaf] of Object.entries(SAVED)) {
      const m = list.match(new RegExp('Goopolla \\(' + size + '\\)(?:(?!Goopolla \\()[^×]){0,260}×(\\d+)'));
      rows.push({ size, saved: count(leaf), shown: m ? Number(m[1]) : null });
    }
    console.log('[TASK-142] saved vs shown: ' + JSON.stringify(rows) + ' | has plain "Goopolla ×13": ' + /Goopolla\s*×\s*13/.test(list));
    for (const r of rows) expect(r.shown, 'Goopolla (' + r.size + ')').toBe(r.saved);
  } finally { await s.close(); }
});

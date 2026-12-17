// TASK-141: the Inventory list must show each Ayatan Sculpture's real count (sum of its saved rows).
// Draws the real Inventory screen with the real saved inventory (fake Rust answers, read-only), then
// reads the number shown on each sculpture's card and compares it with the sum read from inventory.json.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task141' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());

const DATA = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data';
const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'user/inventory.json'), 'utf8'));
const expected = new Map();
for (const r of saved.FusionTreasures ?? []) expected.set(r.ItemType, (expected.get(r.ItemType) ?? 0) + (r.ItemCount ?? 1));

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

const NAMES = { OroFusexA: 'Sah', OroFusexB: 'Ayr', OroFusexC: 'Orta', OroFusexD: 'Vaya', OroFusexE: 'Piv', OroFusexF: 'Anasa', OroFusexG: 'Valana', OroFusexH: 'Zambuka', OroFusexI: 'Chattraka' };

test('Inventory list and Endo planner both show each Ayatan Sculpture count equal to the saved total', async () => {
  const s = await open();
  try {
    // 1) The planner (Ayatan tab): "Sah×15 ..."
    await clickTab(s, /^ayatan$/i);
    // (read the planner numbers now, before the screen switches to the All tab)
    const plannerCounts = {};
    for (const nm of Object.values(NAMES)) {
      const nameNode = [...s.el.querySelectorAll('*')].find((n) => n.children.length === 0 && n.textContent.trim() === nm);
      const countNode = [...(nameNode?.parentElement?.children ?? [])].find((n) => /^×\d+$/.test(n.textContent.trim()));
      plannerCounts[nm] = Number((countNode?.textContent.trim().match(/\d+/) || [])[0] ?? 0);
    }
    // 2) The list (All tab, name search): "Ayatan Sah Sculpture ... ×15"
    await clickTab(s, /^all$/i);
    const box = [...document.querySelectorAll('input')].find((i) => /search/i.test(i.placeholder));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    await React.act(async () => { setter.call(box, 'Ayatan'); box.dispatchEvent(new Event('input', { bubbles: true })); });
    await wait(3000);
    const list = s.text().replace(/\s+/g, ' ');
    const rows = [];
    for (const [type, n] of expected) {
      const name = NAMES[type.split('/').pop()];
      const inList = Number((list.match(new RegExp('Ayatan ' + name + ' Sculpture(?:(?!Ayatan [A-Z][a-z]+ Sculpture)[^×]){0,260}×(\\d+)')) || [])[1] ?? 0);
      const inPlanner = plannerCounts[name];
      rows.push({ name, saved: n, list: inList, planner: inPlanner });
    }
    console.log('[TASK-141] saved vs list vs planner: ' + JSON.stringify(rows));
    for (const r of rows) {
      expect(r.list, r.name + ' list count').toBe(r.saved);
      expect(r.planner, r.name + ' planner count').toBe(r.saved);
    }
  } finally { await s.close(); }
});

// TASK-148: the Inventory item drawer shows exact rank and price for vendor / syndicate items.
// Opens the real Inventory screen with fake Rust answers and real saved data, searches each item,
// clicks its card and reads the drawer text.
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task148' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());
const click = async (el) => { await React.act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))); await wait(300); };
const WANT = [
  ['Sunpoint Plasma Drill', /Smokefinger at Rank 0 \(Neutral\) for 2,500 standing/],
  ['Advanced Nosam Cutter', /Old Man Suumbaat at Rank 4\+ for 1,000 standing/],
  ['Luminous Dye', /Ostron at Rank 0 \(Neutral\) for 100 standing/],
];
test('Inventory drawers show exact rank and price for vendor and syndicate items', async () => {
  const answers = realAnswers();
  const settings = answers.load_settings;
  installFakeRust({ answers: { ...answers, load_settings: () => ({ ...settings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }) } });
  const screen = await drawScreen(() => import('../../src/screens/Inventory.jsx'), { settleMs: 3000 });
  const failures = [];
  try {
    for (const [name, pattern] of WANT) {
      let text = '';
      try {
        const input = screen.el.querySelector('input[type="text"], input[type="search"], input:not([type])');
        if (!input) throw new Error('search box missing');
        await React.act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, name); input.dispatchEvent(new Event('input', { bubbles: true })); });
        await wait(500);
        const card = [...screen.el.querySelectorAll('[data-preview-inventory-card]')].find(e => e.textContent.toLowerCase().includes(name.toLowerCase()));
        if (!card) throw new Error('card missing; screen: ' + screen.text().replace(/\s+/g, ' ').slice(0, 300));
        await click(card); await wait(4000);
        const drawer = screen.el.querySelector('.preview-acq-drawer[role="dialog"]') || screen.el;
        for (const toggle of drawer.querySelectorAll('.preview-acq-alternatives > button[aria-expanded="false"], .preview-acq-source-group button[aria-expanded="false"]')) await click(toggle);
        text = drawer.textContent.replace(/\s+/g, ' ').trim();
        console.log('[TASK148 ' + name + '] ' + text.slice(0, 500));
        if (!pattern.test(text)) throw new Error('drawer lacks rank/price text');
        const close = drawer.querySelector('.preview-acq-close'); if (close) await click(close);
      } catch (error) { failures.push(name + ': ' + error.message); const close = screen.el.querySelector('.preview-acq-close'); if (close) await click(close); }
    }
    expect(failures.length, JSON.stringify(failures)).toBe(0);
  } finally { await screen.close(); }
});

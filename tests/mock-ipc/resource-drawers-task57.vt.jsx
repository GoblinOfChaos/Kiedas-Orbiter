import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task57' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());
const names = ['Melee Upgrade Segment', 'Praghasa Awakened Scene', 'Sunpoint Plasma Drill'];
const click = async (el) => { await React.act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))); await wait(300); };
const settle = () => wait(4000);

test('Inventory drawers for the Task 57 items show a route, not the unresearched line', async () => {
  const answers = realAnswers();
  const settings = answers.load_settings;
  installFakeRust({ answers: { ...answers, load_settings: () => ({ ...settings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }) } });
  const screen = await drawScreen(() => import('../../src/screens/Inventory.jsx'), { settleMs: 3000 });
  const failures = [];
  const dir = path.join(process.env.HOME, '.cache', 'claude-tmp', 'task57-drawers');
  fs.mkdirSync(dir, { recursive: true });
  try {
    for (const name of names) {
      let result = '';
      try {
        const input = screen.el.querySelector('input[type="text"], input[type="search"], input:not([type])');
        if (!input) throw new Error('Inventory search box missing');
        await React.act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, name); input.dispatchEvent(new Event('input', { bubbles: true })); });
        await wait(600);
        const card = [...screen.el.querySelectorAll('[data-preview-inventory-card]')].find(e => e.textContent.toLowerCase().includes(name.toLowerCase()));
        if (!card) throw new Error('Card missing after search; screen: ' + screen.text().replace(/\s+/g, ' ').slice(0, 500));
        await click(card); await settle();
        const drawer = screen.el.querySelector('.preview-acq-drawer[role="dialog"]') || screen.el;
        result = drawer.textContent.replace(/\s+/g, ' ').trim();
        if (/has not been researched yet/i.test(result)) throw new Error('Drawer says not researched');
        if (name === 'Praghasa Awakened Scene' && !/Eris Mortem/.test(result)) throw new Error('Eris Mortem line missing');
        if (name === 'Melee Upgrade Segment' && !/Whispers in the Walls/.test(result)) throw new Error('Whispers in the Walls line missing');
        if (name === 'Melee Upgrade Segment' && /Arcane Slot|Tennokai|Other acquisition sources/.test(result)) throw new Error('flavor text shown as a source: ' + result.slice(0, 300));
        if (name === 'Sunpoint Plasma Drill' && !/Smokefinger/.test(result)) throw new Error('Smokefinger line missing');
        const close = drawer.querySelector('.preview-acq-close'); if (close) await click(close);
      } catch (error) { failures.push(name + ': ' + error.message); result += '\n' + error.message; const close = screen.el.querySelector('.preview-acq-close'); if (close) await click(close); }
      fs.writeFileSync(path.join(dir, name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.txt'), result.trim() + '\n');
      console.log('[TASK-57 ' + name + '] ' + result.slice(0, 700));
    }
    expect(failures.length, 'Problems: ' + JSON.stringify(failures)).toBe(0);
  } finally { await screen.close(); }
});

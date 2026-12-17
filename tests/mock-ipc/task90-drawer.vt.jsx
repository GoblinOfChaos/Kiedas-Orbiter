import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task90drawer' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());
const checks = { 'Vulkar Wraith': /300,000 Credits and 450 Ducats/, 'Prisma Grakata': /100,000 Credits and 610 Ducats/, 'Gorgon Wraith': /traded/, 'Dull Button': /entrance caves/i };
const banned = { 'Vulkar Wraith': /Invasion/i, 'Prisma Grakata': /for and/i, 'Gorgon Wraith': /Invasion|Alert\.\s*[\u2014-]\s*Trading/i, 'Dull Button': /inflict/i };
const names = Object.keys(checks);
const click = async (el) => { await React.act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))); await wait(300); };
const settle = () => wait(4000);

test('Inventory drawers show restored prices and no wrong Invasions line', async () => {
  const answers = realAnswers();
  const settings = answers.load_settings;
  installFakeRust({ answers: { ...answers, load_settings: () => ({ ...settings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }) } });
  const screen = await drawScreen(() => import('../../src/screens/Inventory.jsx'), { settleMs: 3000 });
  const failures = [];
  const dir = path.resolve(process.cwd(), '..', '..', 'evidence', 'task90-drawer');
  fs.mkdirSync(dir, { recursive: true });
  try {
    for (const name of names) {
      let result = '';
      try {
        const input = screen.el.querySelector('input[type="text"], input[type="search"], input:not([type])');
        if (!input) throw new Error('Inventory search box missing');
        await React.act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, name); input.dispatchEvent(new Event('input', { bubbles: true })); });
        await wait(500);
        const card = [...screen.el.querySelectorAll('[data-preview-inventory-card]')].find(e => e.textContent.toLowerCase().includes(name.toLowerCase()));
        if (!card) throw new Error('Arcane card missing after search; screen: ' + screen.text().replace(/\s+/g, ' ').slice(0, 600));
        await click(card); await settle();
        const drawer = screen.el.querySelector('.preview-acq-drawer[role="dialog"]') || screen.el;
        if (!drawer.querySelector('.preview-acq-featured, .preview-acq-alternatives')) throw new Error('Card click did not show a sources list; screen: ' + screen.text().replace(/\s+/g, ' ').slice(0, 6000));
        const more = drawer.querySelector('.preview-acq-alternatives > button');
        if (more && more.getAttribute('aria-expanded') === 'false') await click(more);
        for (const toggle of drawer.querySelectorAll('.preview-acq-source-group button[aria-expanded="false"]')) await click(toggle);
        const rows = [...drawer.querySelectorAll('.preview-acq-featured, .preview-acq-alternatives .preview-acq-alt-row:not(.preview-acq-source-group)')].map(row => {
          const label = row.querySelector('.preview-acq-featured-text, .preview-acq-alt-row-text')?.textContent.trim() || '';
          const chance = row.querySelector('.preview-acq-chance, .preview-acq-chance-sm')?.textContent.trim() || '';
          return [label, chance].filter(Boolean).join(' — ');
        }).filter(Boolean);
        result = drawer.textContent.replace(/\s+/g, ' ').trim() + '\n\nSource lines:\n' + rows.join('\n');
        const joined = rows.join('\n') + ' ' + drawer.textContent;
        if (!checks[name].test(joined)) throw new Error('Expected text missing: ' + checks[name]);
        if (banned[name].test(joined)) throw new Error('Wrong text still shown: ' + banned[name]);
        const close = drawer.querySelector('.preview-acq-close'); if (close) await click(close);
      } catch (error) { failures.push(name + ': ' + error.message); result += '\n' + error.message; const close = screen.el.querySelector('.preview-acq-close'); if (close) await click(close); }
      fs.writeFileSync(path.join(dir, name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.txt'), result.trim() + '\n');
      console.log('[TASK-90 ' + name + '] ' + result);
    }
    expect(failures.length, 'First five problems: ' + JSON.stringify(failures.slice(0, 5))).toBe(0);
  } finally { await screen.close(); }
});

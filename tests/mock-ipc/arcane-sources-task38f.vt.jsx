import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task38f' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());
const names = ['Arcane Steadfast', 'Arcane Double Back', 'Secondary Encumber', 'Arcane Persistence', 'Secondary Fortifier', 'Zid-an Haras'];
const click = async (el) => { await React.act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))); await wait(300); };
const settle = () => wait(4000);

test('Inventory Arcane Sources drawers show the requested routes in percentage order', async () => {
  const answers = realAnswers();
  const settings = answers.load_settings;
  installFakeRust({ answers: { ...answers, load_settings: () => ({ ...settings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }) } });
  const screen = await drawScreen(() => import('../../src/screens/Inventory.jsx'), { settleMs: 3000 });
  const failures = [];
  const dir = path.resolve(process.cwd(), '..', '..', 'evidence', '38f');
  fs.mkdirSync(dir, { recursive: true });
  try {
    const tab = [...screen.el.querySelectorAll('button')].find(b => /^arcanes$/i.test(b.textContent.trim()));
    expect(tab, 'Arcanes category').toBeTruthy();
    await click(tab);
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
        const issues = [];
        let last = Infinity, sawNoChance = false;
        for (const row of rows) { const m = row.match(/(\d+(?:\.\d+)?)\s*%/); if (!m) sawNoChance = true; else { const n = Number(m[1]); if (sawNoChance || n > last) issues.push(row); last = n; } }
        if (issues.length) throw new Error('Percentage order: ' + JSON.stringify(issues.slice(0, 5)));
        const joined = rows.join('\n');
        if (/Deepmines Bounties/.test(joined) && /Nokko: Critter Liberation/.test(joined)) throw new Error('Deepmines repeated under its DE name');
        if (name === 'Zid-an Haras' && rows.filter(r => /Perita|Recall:/.test(r)).length !== 1) throw new Error('Perita mission repeated');
        if (new Set(rows).size !== rows.length) throw new Error('Repeated source line');
        if (['Arcane Steadfast', 'Arcane Double Back', 'Secondary Encumber'].includes(name)) {
          const matches = rows.filter(r => /Tyana Pass|Mirror Defense/i.test(r));
          if (matches.length !== 1 || !/5\.3%/.test(matches[0])) throw new Error('Expected one 5.3% Tyana Pass line: ' + JSON.stringify(matches.slice(0, 5)));
        }
        if (name === 'Arcane Steadfast' && !/Unearth Citrine/i.test(joined)) throw new Error('Unearth Citrine missing');
        if (name === 'Arcane Persistence' && (!/The Descendia.*Steel Path/i.test(joined) || !/shop/i.test(joined))) throw new Error('Descendia or shop missing');
        if (name === 'Secondary Fortifier' && (!/Ordis Shop/i.test(joined) || !/Nightcap Shop/i.test(joined))) throw new Error('Ordis or Nightcap Shop missing');
        if (name === 'Zid-an Haras' && !/The Perita Rebellion[^\n]*20(?:\.0)?%/i.test(joined)) throw new Error('Perita Rebellion 20% missing');
        const close = drawer.querySelector('.preview-acq-close'); if (close) await click(close);
      } catch (error) { failures.push(name + ': ' + error.message); result += '\n' + error.message; const close = screen.el.querySelector('.preview-acq-close'); if (close) await click(close); }
      fs.writeFileSync(path.join(dir, name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.txt'), result.trim() + '\n');
      console.log('[TASK-38F ' + name + '] ' + result);
    }
    expect(failures.length, 'First five problems: ' + JSON.stringify(failures.slice(0, 5))).toBe(0);
  } finally { await screen.close(); }
});

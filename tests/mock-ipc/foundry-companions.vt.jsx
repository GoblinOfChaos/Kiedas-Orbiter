// Foundry Companions tab, drawn from the saved data (read only): the Predasite/Vulpaphyla Antigen and Mutagen parts are listed.
import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

const click = async (el) => { await React.act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }); await wait(500); };

test('Foundry: Companions tab lists the Antigen and Mutagen parts', async () => {
  installFakeRust({ answers: realAnswers({}) });
  const s = await drawScreen(() => import('../../src/screens/Foundry.jsx'), { settleMs: 3000 });
  const tab = [...s.el.querySelectorAll('button')].find((b) => /^companions?$/i.test((b.textContent || '').trim()));
  expect(tab, 'a button named Companions').toBeTruthy();
  await click(tab);
  for (let i = 0; i < 20 && !/virox antigen/i.test(s.text()); i++) await wait(300);
  const text = s.text();
  console.log('[foundry companions text] ' + text.replace(/\s+/g, ' ').slice(0, 500));
  expect(text).toMatch(/virox antigen/i);
  expect(text).toMatch(/tethron antigen/i);
  expect(text).not.toMatch(/foundry\.cat_/);
  await s.close();
});

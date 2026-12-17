// TASK-159: Purified Heciphron (a resource built from a blueprint) is in the Foundry Miscellaneous tab and its panel shows ingredients, the credit cost and where the blueprint comes from (saved data, read only).
import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

const click = async (el) => { await React.act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }); await wait(500); };
const tabButton = (s, re) => [...s.el.querySelectorAll('button')].find((b) => re.test((b.textContent || '').trim()));

test('Foundry: Purified Heciphron is listed and its panel shows ingredients, credits and the blueprint source', async () => {
  installFakeRust({ answers: realAnswers({}) });
  const s = await drawScreen(() => import('../../src/screens/Foundry.jsx'), { settleMs: 3000 });
  for (let i = 0; i < 50 && !tabButton(s, /^melee/i); i++) await wait(300);
  const misc = tabButton(s, /^miscellaneous/i);
  expect(misc, 'a button named Miscellaneous').toBeTruthy();
  await click(misc);
  for (let i = 0; i < 20 && !/purified heciphron/i.test(s.text()); i++) await wait(300);
  expect(s.text()).toMatch(/purified heciphron/i);
  const card = [...s.el.querySelectorAll('button')].find((b) => /purified heciphron/i.test(b.textContent || '') && !/^miscellaneous$/i.test((b.textContent || '').trim()));
  expect(card, 'a card for Purified Heciphron').toBeTruthy();
  await click(card);
  for (let i = 0; i < 10 && !/otak/i.test(s.text()); i++) await wait(300);
  const after = s.text().replace(/\s+/g, ' ');
  console.log('[panel text] ' + after.slice(-700));
  expect(after).toMatch(/heciphron/i);
  expect(after).toMatch(/1,000/);
  expect(after).toMatch(/otak/i);
  expect(after).not.toMatch(/foundry\.[a-z_]+/);
  await s.close();
});

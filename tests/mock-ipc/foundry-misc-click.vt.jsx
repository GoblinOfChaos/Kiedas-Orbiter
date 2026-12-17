// Foundry: the "More Recipes" tab is replaced by a clickable "Miscellaneous" tab; clicking an item opens the normal recipe panel (saved data, read only).
import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

const click = async (el) => { await React.act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }); await wait(500); };
const tabButton = (s, re) => [...s.el.querySelectorAll('button')].find((b) => re.test((b.textContent || '').trim()));

test('Foundry: Miscellaneous tab replaces More Recipes and its items open the recipe panel', async () => {
  installFakeRust({ answers: realAnswers({}) });
  const s = await drawScreen(() => import('../../src/screens/Foundry.jsx'), { settleMs: 3000 });
  for (let i = 0; i < 50 && !tabButton(s, /^melee/i); i++) await wait(300);
  expect(tabButton(s, /^more recipes$/i), 'More Recipes tab must be gone').toBeFalsy();
  console.log('[buttons] ' + [...s.el.querySelectorAll('button')].map((b) => (b.textContent || '').trim().slice(0, 30)).slice(0, 30).join(' / '));
  const misc = tabButton(s, /^miscellaneous/i);
  expect(misc, 'a button named Miscellaneous').toBeTruthy();
  await click(misc);
  for (let i = 0; i < 20 && !/orokin catalyst/i.test(s.text()); i++) await wait(300);
  const before = s.text();
  console.log('[misc tab text] ' + before.replace(/\s+/g, ' ').slice(0, 400));
  expect(before).toMatch(/orokin catalyst/i);
  expect(before).not.toMatch(/foundry\.(cat|group)_/);
  // Hidden recipes must not be offered.
  expect(before).not.toMatch(/alchemist vial ability|incarnon genesis|test forma/i);
  // Click the Orokin Catalyst card: the normal recipe panel opens.
  const card = [...s.el.querySelectorAll('button')].find((b) => /orokin catalyst/i.test(b.textContent || '') && !/^miscellaneous$/i.test((b.textContent || '').trim()));
  expect(card, 'a card for Orokin Catalyst').toBeTruthy();
  await click(card);
  for (let i = 0; i < 10 && !/build time|ingredient|credits|blueprint/i.test(s.text().slice(before.length > 0 ? 0 : 0)); i++) await wait(300);
  const after = s.text();
  console.log('[after click text] ' + after.replace(/\s+/g, ' ').slice(-600));
  expect(after.length).toBeGreaterThan(before.length);
  expect(after).toMatch(/orokin catalyst/i);
  expect(after).not.toMatch(/foundry\.[a-z_]+/);
  await s.close();
});

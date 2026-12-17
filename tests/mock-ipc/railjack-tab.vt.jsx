// Inventory Railjack tab, drawn from the owner's real saved data (read only): the tab has a real name
// and lists Railjack weapons and ship upgrades.
import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

const click = async (el) => { await React.act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }); await wait(500); };

test('Inventory: Railjack tab has a real name and lists Railjack items', async () => {
  installFakeRust({ answers: realAnswers({}) });
  const s = await drawScreen(() => import('../../src/screens/Inventory.jsx'), { settleMs: 3000 });
  expect(s.text()).not.toMatch(/ui\.inventory\.tab_/);
  const tab = [...s.el.querySelectorAll('button')].find((b) => /^railjack$/i.test((b.textContent || '').trim()));
  expect(tab, 'a button named Railjack').toBeTruthy();
  await click(tab);
  for (let i = 0; i < 20 && !/apoc|zetki|lavan|vidar/i.test(s.text()); i++) await wait(300);
  const text = s.text();
  console.log('[railjack tab text] ' + text.replace(/\s+/g, ' ').slice(0, 600));
  expect(text).toMatch(/apoc|zetki|lavan|vidar/i);
  expect(text).not.toMatch(/ui\.inventory\./);
  await s.close();
});

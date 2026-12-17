// TASK-123: draw the real Cosmetics screen with the real saved data (read only, fake Rust side),
// open the Glyph tab, and search for glyphs that must be there and items that must not be.
import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

const searchBox = (el) => el.querySelector('input[type="text"], input[type="search"], input:not([type])');
async function setSearch(el, value) {
  const input = searchBox(el);
  expect(input, 'the Cosmetics search box must exist').toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await React.act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await wait(300);
}
const cardNames = (el) => [...el.querySelectorAll('img[alt]')].map((i) => i.getAttribute('alt')).filter(Boolean);

test('Cosmetics Glyph tab lists the hidden and newly added glyphs, and none of the non-glyphs', async () => {
  installFakeRust({ answers: realAnswers() });
  const s = await drawScreen(() => import('../../src/screens/Cosmetics'), { settleMs: 800 });
  for (let i = 0; i < 80 && /No inventory data|Loading|loading/.test(s.text()); i++) await wait(500);
  const tab = [...s.el.querySelectorAll('button, [role="tab"]')].find((b) => b.textContent.trim() === 'Glyph');
  expect(tab, 'the Glyph tab must exist').toBeTruthy();
  await React.act(async () => tab.click());
  await wait(500);

  const found = {};
  const probes = ['Aztecross', 'Ironmouse', 'Community Citrine', 'Narin Glyph - Bright', 'Qorvex Basilica', 'Zioa Vessel', 'Follie Coulrophobia', 'Carry The Fire', 'Last Laugh'];
  for (const p of probes) { await setSearch(s.el, p); found[p] = s.text().toLowerCase().includes(p.toLowerCase()); }
  const absent = {};
  for (const p of ['Glyph Prism', 'PH_GLYPH', 'Glyphed Sigil', 'Glyphed Clan Sigil']) { await setSearch(s.el, p); absent[p] = !s.text().toLowerCase().includes(p.toLowerCase()); }
  await setSearch(s.el, 'Glyph');
  const sample = cardNames(s.el).length;
  console.log('[TASK-123 screen] present=' + JSON.stringify(found) + ' absent=' + JSON.stringify(absent) + ' cards drawn for search "Glyph"=' + sample);
  const missing = Object.entries(found).filter(([, v]) => !v).map(([k]) => k);
  const shown = Object.entries(absent).filter(([, v]) => !v).map(([k]) => k);
  expect(missing.length, 'glyphs missing from the screen: ' + missing.slice(0, 5).join(', ')).toBe(0);
  expect(shown.length, 'non-glyphs shown on the screen: ' + shown.slice(0, 5).join(', ')).toBe(0);
  // The fake browser has no sound player; a click sound asks for one. That is not part of this check.
  expect(s.errors.filter((e) => !/AudioContext/.test(e))).toEqual([]);
  await s.close();
});

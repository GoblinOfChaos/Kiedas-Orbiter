// TASK-46: inspect the actual drawer text with saved data, without a desktop or network.
import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import { test, expect, afterEach } from 'vitest';
import { mockWindows, mockIPC, clearMocks } from '@tauri-apps/api/mocks';

afterEach(() => clearMocks());

const indexKeys = ['recipeResultIndex', 'marketIndex', 'bundleIndex', 'syndicateIndex', 'wikiSigilIndex', 'wikiVendorIndex', 'wikiTennoGenIndex', 'wikiBaroIndex', 'exportVendorIndex', 'alwaysAvailableIndex', 'glyphSupplementIndex', 'wikiBlueprintIndex', 'wikiResearchIndex', 'relicStateIndex', 'wikiResourceIndex', 'wikiPageAcquisitionIndex', 'wikiAcquisitionStatusIndex', 'exaltedWeaponIndex', 'exportComponentIndex'];
const tidy = (text) => text.replace(/\s+/g, ' ').trim();
const labels = (root, selector) => [...root.querySelectorAll(selector)].map((el) => tidy(el.textContent || ''));
const click = (button) => React.act(async () => button.click());

test('Forma and Forma Blueprint show separate, nonempty routes without repeating a long paragraph', async () => {
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  window.AudioContext ??= class { async suspend() {} };
  const { DATA, installFakeRust, realAnswers, drawScreen, wait } = await import('./kit.jsx');
  const read = (file) => JSON.parse(fs.readFileSync(path.join(DATA, 'data', file), 'utf8'));
  const resources = read('export/ExportResources.json');
  const recipes = read('export/ExportRecipes.json');
  const overrides = read('assets/data/acquisition_overrides.json');
  const wiki = read('assets/data/wiki-page-acquisition.json');
  // These exact identities and the price are checked against the saved DE export.
  const forma = Object.entries(resources).find(([key]) => key === '/Lotus/Types/Items/MiscItems/Forma');
  expect(forma, 'saved DE Forma record').toBeTruthy();
  const blueprint = Object.entries(recipes).find(([, value]) => value.resultType === forma[0]);
  expect(blueprint, 'saved DE recipe producing Forma').toBeTruthy();
  expect(forma[1].platinumCost, 'saved DE finished-item price').toBeGreaterThan(0);
  expect(blueprint[1].excludeFromMarket, 'DE excludes the blueprint from the Market').toBe(true);
  expect(wiki.Forma.sources.length).toBeGreaterThan(0);
  expect(wiki['Forma Blueprint'].sources.length).toBeGreaterThan(0);

  installFakeRust({ answers: realAnswers({ load_settings: () => ({ gameLocale: 'en', uiLocale: 'en' }) }) });
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
  const { getAcquisitionInfo, splitAcquisitionRouteText } = await import('../../src/lib/acquisitionInfo');
  const { default: Drawer } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer');
  function Drawers() {
    const ctx = useMonitoring();
    const [selected, select] = useState(null);
    if (!ctx.exportData || !ctx.dropIndex) return <p>Waiting for saved data</p>;
    const info = selected ? getAcquisitionInfo(selected.uniqueName, selected.displayName, ctx.dropIndex, overrides, ...indexKeys.map((key) => ctx[key])) : null;
    return <>
      <button data-test-item="forma" onClick={() => select({ uniqueName: forma[0], displayName: 'Forma' })}>Forma</button>
      <button data-test-item="blueprint" onClick={() => select({ uniqueName: blueprint[0], displayName: 'Forma Blueprint' })}>Forma Blueprint</button>
      <Drawer item={selected ? { ...selected, info } : null} onClose={() => select(null)} />
    </>;
  }

  const screen = await drawScreen(async () => ({ default: Drawers }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && !screen.el.querySelector('[data-test-item="forma"]'); attempt++) await wait(500);
    expect(screen.el.querySelector('[data-test-item="forma"]'), 'saved app data finished loading').toBeTruthy();
    for (const kind of ['forma', 'blueprint']) {
      await click(screen.el.querySelector(`[data-test-item="${kind}"]`));
      await wait(100);
      const drawer = screen.el.querySelector('[role="dialog"]');
      expect(drawer).toBeTruthy();
      // Open all alternatives and groups so hidden routes cannot escape the check.
      for (let depth = 0; depth < 4; depth++) {
        const closed = [...drawer.querySelectorAll('button[aria-expanded="false"]')];
        if (!closed.length) break;
        for (const button of closed) await click(button);
      }
      const own = labels(drawer, '.preview-acq-featured-text, .preview-acq-alt-row-text');
      const blueprintRows = labels(drawer, '[data-blueprint-source-row] > span:first-child');
      const all = [...own, ...blueprintRows];
      console.log(`[TASK-46 ${kind}] ${JSON.stringify({ own, blueprintRows })}`);
      expect.soft(own.length, `${kind}: acquisition routes are present`).toBeGreaterThan(0);
      expect.soft(all.every(Boolean), `${kind}: no empty route rows`).toBe(true);
      expect.soft(drawer.querySelector('.preview-acq-no-source'), `${kind}: no empty-source fallback`).toBeNull();
      const prose = all.filter((text) => /\b(?:purchased|received|found|sold|blueprint drops)\b/i.test(text));
      expect.soft(prose.length, `${kind}: meaningful acquisition text remains`).toBeGreaterThan(0);
      // The drawer adds “— Forma” after some routes; that label is not another route.
      expect.soft(prose.filter((text) => text.length > 300 || splitAcquisitionRouteText(text.replace(/\s+—\s+Forma(?: Blueprint)?$/, '')).length > 1), `${kind}: each route gets its own row`).toEqual([]);
      expect.soft(prose.filter((text, i) => prose.indexOf(text) !== i), `${kind}: no repeated acquisition paragraphs`).toEqual([]);
      const ownMarket = own.filter((text) => /\bMarket\b/i.test(text) && /Platinum/i.test(text));
      if (kind === 'forma') {
        expect.soft(ownMarket.some((text) => new RegExp(`\\b${forma[1].platinumCost} Platinum\\b`).test(text)), 'complete Forma retains its DE Market price').toBe(true);
        for (const route of wiki.Forma.sources) {
          expect.soft(own.filter((text) => text.includes(tidy(route.text))), 'finished Forma Wiki route appears once').toHaveLength(1);
        }
        expect.soft(blueprintRows.filter((text) => /Purchased complete|Sold fully built|three-Forma bundle/i.test(text)), 'blueprint section excludes complete-item purchases').toEqual([]);
      } else {
        expect.soft(ownMarket, 'Forma Blueprint does not inherit the finished Forma Market price').toEqual([]);
        for (const route of wiki['Forma Blueprint'].sources) {
          expect.soft(own.filter((text) => text.includes(tidy(route.text))), 'each saved blueprint Wiki route appears once in its own row').toHaveLength(1);
        }
      }
    }
    expect(screen.errors, 'no screen errors').toEqual([]);
  } finally {
    await screen.close();
  }
});

// TASK-80: check the real resource drawers against saved, read-only data.
// No app changes, real desktop, browser window, or network requests.
import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import { test, expect, afterEach } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';
import wiki from '../../src-tauri/data/assets/data/wiki-resource-sources.json';
import overrides from '../../src-tauri/data/assets/data/acquisition_overrides.json';
import acquisitionItems from '../../src-tauri/data/assets/data/warframe-items-acquisition.json';

mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');

afterEach(() => clearMocks());

// Only four names are spelled out in the card. The other seven are an
// explicit additional sample, not a claim to recover the absent old report.
const namedInCard = ['Alloy Plate', 'Argon Crystal', 'Circuits', 'Control Module'];
const names = [...namedInCard, 'Ferrite', 'Gallium', 'Morphics', 'Nano Spores', 'Neural Sensors', 'Neurodes', 'Orokin Cell'];
const indexKeys = ['recipeResultIndex', 'marketIndex', 'bundleIndex', 'syndicateIndex', 'wikiSigilIndex', 'wikiVendorIndex', 'wikiTennoGenIndex', 'wikiBaroIndex', 'exportVendorIndex', 'alwaysAvailableIndex', 'glyphSupplementIndex', 'wikiBlueprintIndex', 'wikiResearchIndex', 'relicStateIndex', 'wikiResourceIndex', 'wikiPageAcquisitionIndex', 'wikiAcquisitionStatusIndex', 'exaltedWeaponIndex', 'exportComponentIndex'];
const readSaved = (file) => JSON.parse(fs.readFileSync(path.join(DATA, 'data/assets/data', file), 'utf8'));
const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();

function matchingOverrideKeys(value, targetNames, found = []) {
  for (const [key, child] of Object.entries(value || {})) {
    if (targetNames.includes(key.toLowerCase().trim())) found.push(key);
    if (child && typeof child === 'object') matchingOverrideKeys(child, targetNames, found);
  }
  return found;
}

test('TASK-80: the four old decoration overrides stay absent and eleven resources retain documented Wiki entries', () => {
  for (const table of [overrides, readSaved('acquisition_overrides.json')]) {
    expect.soft(matchingOverrideKeys(table, namedInCard.map((name) => name.toLowerCase()))).toEqual([]);
  }
  for (const table of [wiki, readSaved('wiki-resource-sources.json')]) {
    for (const name of names) {
      const entry = table[name.toLowerCase()];
      expect.soft(entry, name + ': documented Wiki entry').toBeTruthy();
      expect.soft(entry?.url, name + ': official Wiki link').toMatch(/^https:\/\/wiki\.warframe\.com\/w\//);
      expect.soft(entry?.revid, name + ': recorded Wiki revision').toBeTruthy();
      expect.soft(entry?.foundText, name + ': usable location paragraph').toMatch(/\b(?:found|acquired)\b/i);
    }
  }
});

test('TASK-80: resource drawers show complete Wiki paragraphs and all ten Alloy Plate reward locations', async () => {
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', 'cursor-style': 'system' }),
  }) });
  const savedOverrides = readSaved('acquisition_overrides.json');
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
  const { default: Drawer } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer');
  const { getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo');
  let context;
  let selectedInfo;

  function Resources() {
    const ctx = useMonitoring();
    const [selected, select] = useState(null);
    context = ctx;
    if (!ctx.exportData || !ctx.dropIndex) return <p>Waiting for saved data</p>;
    const records = Object.entries(ctx.exportData.ExportResources || {});
    const items = names.map((name) => {
      const match = records.find(([, entry]) => (ctx.dict[entry.name] || entry.name) === name);
      return match ? { uniqueName: match[1].uniqueName || match[0], displayName: name } : null;
    });
    selectedInfo = selected && getAcquisitionInfo(selected.uniqueName, selected.displayName, ctx.dropIndex, savedOverrides, ...indexKeys.map((key) => ctx[key]));
    return <>
      {items.map((item, index) => item && <button key={item.uniqueName} data-task-resource={index} onClick={() => select(item)}>{item.displayName}</button>)}
      <Drawer item={selected && { ...selected, info: selectedInfo }} onClose={() => select(null)} />
    </>;
  }

  const screen = await drawScreen(async () => ({ default: Resources }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && screen.el.querySelectorAll('[data-task-resource]').length !== names.length; attempt++) await wait(500);
    expect(screen.el.querySelectorAll('[data-task-resource]'), 'all selected resources exist in saved game exports').toHaveLength(names.length);
    expect(context.inventoryData, 'real saved player data loaded').toBeTruthy();
    const alloy = acquisitionItems.find((item) => item.name === 'Alloy Plate');
    expect(alloy?.drops, 'ten cached reward locations, independent of the five grouped Wiki rows').toHaveLength(10);

    for (const [index, name] of names.entries()) {
      await React.act(async () => screen.el.querySelector(`[data-task-resource="${index}"]`).click());
      await wait(100);
      const drawer = screen.el.querySelector('[role="dialog"]');
      expect(drawer, name + ': drawer opened').toBeTruthy();
      expect.soft(drawer.querySelector('h2')?.textContent).toBe(name);
      for (let count = 0; count < 50; count++) {
        const closed = drawer.querySelector('button[aria-expanded="false"]');
        if (!closed) break;
        await React.act(async () => closed.click());
      }
      expect.soft(drawer.querySelector('button[aria-expanded="false"]'), name + ': every location group inspected').toBeNull();
      const rows = [...drawer.querySelectorAll('.preview-acq-featured-text, .preview-acq-alternatives .preview-acq-alt-row-text')].map((row) => normalize(row.textContent));
      const text = rows.join(' ');
      const entry = wiki[name.toLowerCase()];
      // Test every sentence independently: the app may legitimately split a
      // paragraph into several rows, but must not lose its useful content.
      for (const sentence of entry.foundText.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || []) {
        expect.soft(text, name + ': complete Wiki sentence: ' + sentence.trim()).toContain(normalize(sentence));
      }
      expect.soft(selectedInfo.wikiLink?.url, name + ': correct resource page').toBe(entry.url);
      expect.soft(selectedInfo.sources.some((row) => row.resourceWiki && /^Warframe Wiki/.test(row.source || '')), name + ': Wiki content reaches the drawer').toBe(true);
      expect.soft(text, name + ': no decoration instructions or raw Wiki markup').not.toMatch(/vast selection of decorations|\{\{|\}\}|\[\[|\]\]/i);
      expect.soft(drawer.querySelector('.preview-acq-no-source'), name + ': no missing-entry message').toBeNull();

      if (index === 0) {
        const missionRows = selectedInfo.sources.filter((row) => row.type === 'mission' && row.source === 'warframe-items');
        expect.soft(missionRows, 'all ten reward rows survive acquisition lookup').toHaveLength(10);
        const visibleRewardRows = new Set();
        for (const drop of alloy.drops) {
          expect.soft(missionRows.some((row) => row.location === drop.location && row.chance === drop.chance), drop.location + ': cached location and chance preserved').toBe(true);
          const [, planet, node, rotation] = drop.location.match(/^([^/]+)\/(.+), Rotation ([A-D])$/);
          const found = rows.find((row) => row.startsWith(node + ' — ' + planet + ' — Rot ' + rotation));
          expect.soft(found, drop.location + ': visible as an individual reward row').toBeTruthy();
          if (found) visibleRewardRows.add(found);
        }
        expect.soft(visibleRewardRows.size, 'ten distinct reward locations visible after opening alternatives').toBe(10);
        for (const node of ['Ishtar, Venus', 'Terminus, Mercury', 'Gradivus, Mars']) {
          expect.soft(text, 'Wiki cache nodes remain useful: ' + node).toContain(node);
        }
        console.log('[TASK-80] Alloy Plate: Wiki groups=' + entry.drops.length + ', resolved reward rows=' + missionRows.length + ', distinct visible reward rows=' + visibleRewardRows.size);
      }
      console.log('[TASK-80] ' + name + ': ' + rows.length + ' visible instruction rows; paragraph=' + JSON.stringify(entry.foundText));
    }
    expect.soft(rust.count('load_cached_inventory')).toBeGreaterThan(0);
    expect.soft(screen.errors).toEqual([]);
  } finally { await screen.close(); }
});

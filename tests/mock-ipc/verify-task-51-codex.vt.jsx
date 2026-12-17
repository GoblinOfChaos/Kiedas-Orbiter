// TASK-51: inspect the real drawer's words, not merely whether it opens.
// Saved exports and player files are read only; no network or desktop is used.
import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import { test, expect, afterEach } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';
import localOverrides from '../../src-tauri/data/assets/data/acquisition_overrides.json';
import localPages from '../../src-tauri/data/assets/data/wiki-page-acquisition.json';

// Settings subscribe on import. Supply the fake desktop before loading kit,
// as in relic-group-drawer.vt.jsx; no sound device exists in this test.
mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');

afterEach(() => clearMocks());

const names = ['Hyacinth Fur Pattern', 'Karak Wraith', 'Karak Wraith Barrel'];
const hyacinth = 'Obtained as one of the natural fur patterns of a hatched Kavat.';
const barrel = 'The Karak Wraith blueprint and parts can be obtained as Invasion rewards; its components can also be traded.';
const karak = [
  'Obtained as blueprint and part rewards from Invasions.',
  'Requires Mastery Rank 7 to acquire the blueprint.',
  'Components can be traded.',
];
const readSaved = (relative) => JSON.parse(fs.readFileSync(path.join(DATA, 'data', relative), 'utf8'));
const indexKeys = ['recipeResultIndex', 'marketIndex', 'bundleIndex', 'syndicateIndex', 'wikiSigilIndex', 'wikiVendorIndex', 'wikiTennoGenIndex', 'wikiBaroIndex', 'exportVendorIndex', 'alwaysAvailableIndex', 'glyphSupplementIndex', 'wikiBlueprintIndex', 'wikiResearchIndex', 'relicStateIndex', 'wikiResourceIndex', 'wikiPageAcquisitionIndex', 'wikiAcquisitionStatusIndex', 'exaltedWeaponIndex', 'exportComponentIndex'];
const rowSelector = '.preview-acq-featured-text, .preview-acq-alt-row-text, .preview-acq-ingredient-source-row > span:first-child';
const broken = /\{\{|\}\}|\[\[|\]\]|\bfor\s*(?:[.,]|$)|\b(?:type|class)\s*=|^\s*\(|\b(?:and|or)\s*[.,]$/i;

test('the three recorded repairs remain complete and survive sentence cleanup', async () => {
  installFakeRust({ answers: realAnswers() });
  const { WARFRAME_ACQUISITIONS } = await import('../../src/lib/acquisitionData');
  const { toCurrentSourceSentences } = await import('../../src/lib/acquisitionText');
  const savedOverrides = readSaved('assets/data/acquisition_overrides.json');
  const savedPages = readSaved('assets/data/wiki-page-acquisition.json');
  // Independent expected sentences make this fail if the recorded corrections
  // are removed, even if another source happens to mask them in a drawer.
  for (const overrides of [localOverrides, savedOverrides]) {
    expect.soft(overrides.components[names[0]]).toBe(hyacinth);
    expect.soft(toCurrentSourceSentences(overrides.components[names[0]])).toEqual([hyacinth]);
  }
  for (const pages of [localPages, savedPages]) {
    expect.soft(pages[names[2]].text).toBe(barrel);
    expect.soft(toCurrentSourceSentences(pages[names[2]].text)).toEqual([barrel]);
  }
  expect.soft(WARFRAME_ACQUISITIONS['karak wraith'].general).toBe(karak.join(' '));
  expect.soft(toCurrentSourceSentences(WARFRAME_ACQUISITIONS['karak wraith'].general)).toEqual(karak);
});

test('all three real-data drawers retain useful instructions and have no empty or broken instruction rows', async () => {
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', 'cursor-style': 'system' }),
  }) });
  const overrides = readSaved('assets/data/acquisition_overrides.json');
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
  const { default: Drawer } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer');
  const { getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo');
  let context;

  function Drawers() {
    const ctx = useMonitoring();
    const [selected, select] = useState(null);
    context = ctx;
    if (!ctx.exportData || !ctx.dropIndex) return <p>Waiting for saved data</p>;
    // Resolve identities from saved DE records and their name dictionary.
    // Do not invent paths or depend on the player owning these items.
    const records = ['ExportCustoms', 'ExportWeapons', 'ExportResources'].flatMap((table) => Object.entries(ctx.exportData[table] || {}));
    const items = names.map((name) => {
      const match = records.find(([, entry]) => (ctx.dict[entry.name] || entry.name) === name);
      return match ? { uniqueName: match[0], displayName: name } : null;
    });
    const item = selected && {
      ...selected,
      info: getAcquisitionInfo(selected.uniqueName, selected.displayName, ctx.dropIndex, overrides, ...indexKeys.map((key) => ctx[key])),
    };
    return <>
      {items.map((entry, index) => entry && <button key={entry.uniqueName} data-task-item={index} onClick={() => select(entry)}>{entry.displayName}</button>)}
      <Drawer item={item} onClose={() => select(null)} />
    </>;
  }

  const screen = await drawScreen(async () => ({ default: Drawers }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && screen.el.querySelectorAll('[data-task-item]').length !== 3; attempt++) await wait(500);
    expect(screen.el.querySelectorAll('[data-task-item]'), 'all three items must exist in the real saved exports').toHaveLength(3);
    expect(context.inventoryData, 'the player data must have loaded').toBeTruthy();
    for (const [index, name] of names.entries()) {
      await React.act(async () => screen.el.querySelector(`[data-task-item="${index}"]`).click());
      await wait(200);
      const drawer = screen.el.querySelector('[role="dialog"]');
      expect(drawer, name + ' drawer').toBeTruthy();
      expect.soft(drawer.querySelector('h2').textContent).toBe(name);
      // Inspect initially hidden alternatives and groups, including blueprint
      // and ingredient rows. The limit prevents an accidental endless loop.
      for (let count = 0; count < 30; count++) {
        const closed = drawer.querySelector('button[aria-expanded="false"]');
        if (!closed) break;
        await React.act(async () => closed.click());
      }
      expect.soft(drawer.querySelector('button[aria-expanded="false"]'), name + ': all source groups inspected').toBeNull();
      const rows = [...drawer.querySelectorAll(rowSelector)].map((row) => row.textContent.trim());
      console.log('[TASK-51] ' + name + ': ' + JSON.stringify(rows));
      expect.soft(rows.length, name + ': removing bad text must not remove all instructions').toBeGreaterThan(0);
      for (const row of rows) {
        expect.soft(row, name + ': no empty instruction rows').not.toBe('');
        expect.soft(row, name + ': no broken sentence fragments or wiki markup').not.toMatch(broken);
      }
      const ownRows = [...drawer.querySelectorAll('.preview-acq-featured-text, .preview-acq-alternatives .preview-acq-alt-row-text')].map((row) => row.textContent.trim());
      if (index === 0) expect.soft(ownRows.some((row) => row === hyacinth || row.startsWith(hyacinth + ' — ')), name + ': preserve the complete sentence, allowing an appended place label').toBe(true);
      else expect.soft(ownRows.some((row) => /\bInvasions?\b/i.test(row) && /\b(?:reward|rewards|obtained|obtain|complete|completing|siding)\b/i.test(row)), name + ': an actionable Invasion instruction must remain').toBe(true);
      expect.soft(drawer.querySelector('.preview-acq-no-source'), name + ': must not fall back to no acquisition information').toBeNull();
    }
    expect.soft(screen.errors).toEqual([]);
    expect.soft(rust.count('load_cached_inventory')).toBeGreaterThan(0);
  } finally { await screen.close(); }
});

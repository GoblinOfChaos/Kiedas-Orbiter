// TASK-83: compare actual item/Blueprint drawer words using saved data read only.
import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import { test, expect, afterEach } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');

const names = ['Titan Extractor Prime', 'Distilling Extractor Prime'];
// Independent expected wording from the supplied Wiki extractor record,
// https://wiki.warframe.com/w/Extractor, revision 2783845.
const expectedRoute = 'Vaulted: not sold in the Market. Obtainable through Prime Resurgence when it is in rotation.';
const indexKeys = ['recipeResultIndex', 'marketIndex', 'bundleIndex', 'syndicateIndex', 'wikiSigilIndex', 'wikiVendorIndex', 'wikiTennoGenIndex', 'wikiBaroIndex', 'exportVendorIndex', 'alwaysAvailableIndex', 'glyphSupplementIndex', 'wikiBlueprintIndex', 'wikiResearchIndex', 'relicStateIndex', 'wikiResourceIndex', 'wikiPageAcquisitionIndex', 'wikiAcquisitionStatusIndex', 'exaltedWeaponIndex', 'exportComponentIndex'];
const click = async (button) => React.act(async () => button.click());
afterEach(() => clearMocks());

test('TASK-83: both Prime Extractors and their separate Blueprints show the same complete current route', async () => {
  const inventoryPath = path.join(DATA, 'data/user/inventory.json');
  const inventoryBefore = fs.readFileSync(inventoryPath);
  const overrides = JSON.parse(fs.readFileSync(path.join(DATA, 'data/assets/data/acquisition_overrides.json'), 'utf8'));
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', 'cursor-style': 'system' }),
  }) });
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
  const { default: Drawer } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer');
  const { getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo');
  let context;
  let entries = [];

  function Extractors() {
    const ctx = useMonitoring();
    const [selected, select] = useState(null);
    context = ctx;
    if (!ctx.inventoryData || !ctx.exportData || !ctx.dropIndex || !ctx.recipeResultIndex) return <p>Waiting for saved data</p>;
    // Use the real inventory catalog, rather than inventing test-only item
    // records or merging the Blueprint with its finished extractor.
    entries = names.flatMap((name) => [name, name + ' Blueprint'])
      .map((name) => ctx.inventoryData.all.find((item) => item.name === name));
    const selectedEntry = selected === null ? null : entries[selected];
    const item = selectedEntry && {
      uniqueName: selectedEntry.unique_name,
      displayName: selectedEntry.name,
      image: selectedEntry.image,
      owned: selectedEntry.owned,
      info: getAcquisitionInfo(selectedEntry.real_unique_name || selectedEntry.unique_name, selectedEntry.name, ctx.dropIndex, overrides, ...indexKeys.map((key) => ctx[key])),
    };
    return <>
      {entries.map((entry, index) => entry && <button key={entry.unique_name} data-task-entry={index} onClick={() => select(index)}>{entry.name}</button>)}
      <Drawer item={item} onClose={() => select(null)} />
    </>;
  }

  const screen = await drawScreen(async () => ({ default: Extractors }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && screen.el.querySelectorAll('[data-task-entry]').length !== 4; attempt++) await wait(500);
    expect(screen.el.querySelectorAll('[data-task-entry]'), 'four separate catalog entries from the real saved inventory').toHaveLength(4);
    expect(rust.count('load_cached_inventory'), 'saved inventory was actually loaded').toBeGreaterThan(0);
    expect(new Set(entries.map((entry) => entry.unique_name)).size, 'item and Blueprint identities remain separate').toBe(4);
    for (let index = 0; index < entries.length; index += 2) {
      const blueprint = entries[index + 1];
      const recipe = context.exportData.ExportRecipes[blueprint.real_unique_name || blueprint.unique_name];
      expect(recipe?.resultType, blueprint.name + ': official recipe builds the paired extractor').toBe(entries[index].real_unique_name || entries[index].unique_name);
    }

    const routes = [];
    for (const [index, entry] of entries.entries()) {
      await click(screen.el.querySelector(`[data-task-entry="${index}"]`));
      await wait(100);
      const drawer = screen.el.querySelector('[role="dialog"]');
      expect(drawer, entry.name + ': drawer opened').toBeTruthy();
      expect(drawer.querySelector('h2')?.textContent, 'switching entries changes the heading').toBe(entry.name);
      // Compare all top-level acquisition instructions, including alternatives.
      // Construction ingredients have their own acquisition routes and are
      // deliberately outside this comparison of the extractor's own route.
      for (let count = 0; count < 30; count++) {
        const closed = drawer.querySelector('button[aria-expanded="false"]');
        if (!closed) break;
        await click(closed);
      }
      expect(drawer.querySelector('button[aria-expanded="false"]'), 'no acquisition group left unchecked').toBeNull();
      const rows = [...drawer.querySelectorAll('.preview-acq-featured-text, .preview-acq-alternatives .preview-acq-alt-row-text')]
        .map((row) => row.textContent.replace(/\s+/g, ' ').trim());
      routes.push(rows);
      console.log('[TASK-83] ' + entry.name + ' (' + entry.unique_name + '): ' + JSON.stringify(rows));
      // The shared drawer appends the paired item's name to both entries.
      // Keep that exact label in the expectation, independently of its output.
      const expectedLabel = expectedRoute + ' — ' + names[Math.floor(index / 2)];
      expect.soft(rows, entry.name + ': full recorded route and paired item label').toEqual([expectedLabel]);
      expect.soft(drawer.querySelector('.preview-acq-no-source'), entry.name + ': useful instructions remain').toBeNull();
    }
    for (let index = 0; index < routes.length; index += 2) {
      expect.soft(routes[index + 1], names[index / 2] + ': Blueprint and item instructions match exactly').toEqual(routes[index]);
    }
    expect(screen.errors).toEqual([]);
    expect(fs.readFileSync(inventoryPath).equals(inventoryBefore), 'saved inventory remains unchanged').toBe(true);
    console.log('[TASK-83] COMPLETE: four separate entries and both drawer pairs compared against the complete recorded route.');
  } finally { await screen.close(); }
});

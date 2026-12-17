// TASK-93: existing acquisition correction only; real saved files are read only.
import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import { test, expect, afterEach } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');
const indexKeys = ['recipeResultIndex', 'marketIndex', 'bundleIndex', 'syndicateIndex', 'wikiSigilIndex', 'wikiVendorIndex', 'wikiTennoGenIndex', 'wikiBaroIndex', 'exportVendorIndex', 'alwaysAvailableIndex', 'glyphSupplementIndex', 'wikiBlueprintIndex', 'wikiResearchIndex', 'relicStateIndex', 'wikiResourceIndex', 'wikiPageAcquisitionIndex', 'wikiAcquisitionStatusIndex', 'exaltedWeaponIndex', 'exportComponentIndex'];
const generic = /Built in the Foundry from a blueprint(?: and its components)?/;
// These are the two historical app messages, not invented game routes.
const messages = ['Built in the Foundry from a blueprint.', 'Built in the Foundry from a blueprint and its components.'];
const canonical = (value) => value?.replace('/StoreItems/', '/');
const click = async (button) => React.act(async () => button.click());
afterEach(() => clearMocks());

test('TASK-93: saved blueprint records precede recipe prose; both drawers hide repeated crafting prose for Nunchasa Blueprint and 16 saved samples', async () => {
  const inventoryPath = path.join(DATA, 'data/user/inventory.json');
  const inventoryBefore = fs.readFileSync(inventoryPath);
  const overrides = JSON.parse(fs.readFileSync(path.join(DATA, 'data/assets/data/acquisition_overrides.json'), 'utf8'));
  const rust = installFakeRust({ answers: realAnswers({ load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', 'cursor-style': 'system' }) }) });
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
  const { useUi } = await import('../../src/contexts/UiContext');
  const { default: Stable } = await import('../../src/components/AcquisitionDrawer');
  const { default: Preview } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer');
  const { getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo');
  const { assembleAcquisitionDrawer, getSourceLabel } = await import('../../src/lib/acquisitionDrawerContract');
  const { isGenericAcquisition } = await import('../../src/lib/codexSupplement');
  let context;
  let samples;
  let shownItem;
  let ui;
  const acquire = (entry) => getAcquisitionInfo(entry.uniqueName, entry.displayName, context.dropIndex, overrides, ...indexKeys.map((key) => context[key]));

  function Samples() {
    const ctx = useMonitoring();
    ui = useUi();
    const [selection, select] = useState(null);
    context = ctx;
    if (!ctx.inventoryData || !ctx.recipeResultIndex || !ctx.exportData || !ctx.dropIndex) return <p>Waiting for saved data</p>;
    if (!samples) {
      const blueprints = ctx.inventoryData.all.filter((entry) => / Blueprint$/.test(entry.name || ''))
        .map((entry) => {
          const uniqueName = canonical(entry.real_unique_name || entry.unique_name);
          const recipe = ctx.recipeResultIndex.blueprintResultIndex.get(uniqueName);
          return { uniqueName, displayName: entry.name, recipe };
        }).filter((entry) => entry.recipe?.ingredients?.length && ctx.exportData.ExportWeapons?.[entry.recipe.resultType]);
      const target = blueprints.find((entry) => entry.displayName === 'Nunchasa Blueprint');
      samples = target ? [target, ...blueprints.filter((entry) => entry.uniqueName !== target.uniqueName)
        .sort((a, b) => a.displayName.localeCompare(b.displayName)).slice(0, 16)] : [];
      for (const entry of samples) entry.info = acquire(entry);
    }
    const entry = selection && samples[selection.index];
    // Controlled regression input: real recipe and real routes, with the old
    // app sentence deliberately placed first. No acquisition fact is invented.
    shownItem = entry && {
      ...entry,
      info: selection.inject ? {
        ...entry.info,
        recipe: entry.info.recipe || entry.recipe,
        sources: [{ type: 'non-drop', text: messages[selection.index % messages.length] }, ...(entry.info.sources || [])],
      } : entry.info,
    };
    return <>
      {samples.map((entry, index) => <React.Fragment key={entry.uniqueName}>
        <button data-task-real={index} onClick={() => select({ index, inject: false })}>{entry.displayName}</button>
        <button data-task-inject={index} onClick={() => select({ index, inject: true })}>Check repeated sentence</button>
      </React.Fragment>)}
      <section data-task-stable><Stable item={shownItem} onClose={() => select(null)} /></section>
      <section data-task-preview><Preview item={shownItem} onClose={() => select(null)} /></section>
    </>;
  }

  const screen = await drawScreen(async () => ({ default: Samples }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && !screen.el.querySelector('[data-task-real]'); attempt++) await wait(500);
    expect(samples?.length, 'Nunchasa Blueprint plus 16 separate saved weapon blueprints').toBe(17);
    expect(new Set(samples.map((entry) => entry.uniqueName)).size).toBe(17);
    expect(rust.count('load_cached_inventory'), 'owner inventory was read through the existing test kit').toBeGreaterThan(0);

    // Isolate late blueprint records using actual saved data. Find the first
    // recipe that genuinely falls back to Foundry prose without its wiki map,
    // then require that supplying its saved blueprint details supersedes it.
    // These records can contain only crafting details: this checks ordering,
    // and does not claim they establish where a blueprint is obtained.
    // This guards ordering independently of any early Market/table route.
    let witness;
    for (const [uniqueName, recipe] of context.recipeResultIndex) {
      const record = context.exportData.ExportWeapons?.[uniqueName];
      const displayName = context.dict[record?.name] || record?.name;
      if (!displayName || !context.wikiBlueprintIndex?.has(displayName.toLowerCase())) continue;
      const args = indexKeys.map((key) => key === 'recipeResultIndex' ? context.recipeResultIndex : undefined);
      const fallback = getAcquisitionInfo(uniqueName, displayName, {}, {}, ...args);
      if (!fallback.sources?.some((row) => generic.test(row.text || ''))) continue;
      witness = { uniqueName, displayName, recipe, fallback, args };
      break;
    }
    expect(witness, 'saved blueprint record with a reachable generic recipe fallback').toBeTruthy();
    witness.args[indexKeys.indexOf('wikiBlueprintIndex')] = context.wikiBlueprintIndex;
    const concrete = getAcquisitionInfo(witness.uniqueName, witness.displayName, {}, {}, ...witness.args);
    expect.soft(concrete.sources.length, 'recorded blueprint details must remain available').toBeGreaterThan(0);
    expect.soft(concrete.sources.some((row) => generic.test(row.text || '')), 'saved blueprint record must precede the recipe fallback').toBe(false);
    expect.soft(concrete.sources.some((row) => row.source === 'Warframe Wiki'), 'the isolated saved wiki record actually supplied the details').toBe(true);
    expect.soft(concrete.recipe?.blueprintUniqueName).toBe(witness.recipe.blueprintUniqueName);
    console.log('[TASK-93] Ordering witness: ' + witness.displayName + ' (' + witness.uniqueName + '); with saved blueprint record: ' + JSON.stringify(concrete.sources.slice(0, 5)));

    for (const text of messages) {
      expect.soft(isGenericAcquisition({ sources: [{ type: 'non-drop', text }] }), 'old generic sentence permits enrichment: ' + text).toBe(true);
    }
    // This recognizer checks the historical Foundry opening specifically.
    expect.soft(isGenericAcquisition(concrete), 'wiki wording does not match the Foundry opening').toBe(false);

    let actualPanels = 0;
    let controlledPanels = 0;
    for (const [index, entry] of samples.entries()) {
      for (const inject of [false, true]) {
        await click(screen.el.querySelector(`[data-task-${inject ? 'inject' : 'real'}="${index}"]`));
        const assembled = assembleAcquisitionDrawer(shownItem, { exportData: context.exportData, dropIndex: context.dropIndex, t: ui.t });
        const ownLabels = assembled.displaySources.map((row) => getSourceLabel(row, ui.t, ui.i18nData));
        expect.soft(ownLabels.some((label) => generic.test(label)), entry.displayName + ': shared top-level list excludes generic prose').toBe(false);
        for (const mode of ['stable', 'preview']) {
          const panel = screen.el.querySelector(`[data-task-${mode}]`);
          expect.soft(panel.querySelector(mode === 'stable' ? 'h3' : 'h2')?.textContent, mode + ': correct sample opened').toBe(entry.displayName);
          // Expand all real groups before checking, so hidden alternatives
          // cannot conceal the offending sentence from the check.
          for (let step = 0; step < 80; step++) {
            const closed = panel.querySelector('button[aria-expanded="false"]');
            if (!closed) break;
            await click(closed);
          }
          expect.soft(panel.querySelector('button[aria-expanded="false"]'), mode + ': every group inspected').toBeNull();
          expect.soft(generic.test(panel.textContent), mode + ': repeated crafting sentence is absent for ' + entry.displayName).toBe(false);
          if (inject) {
            // The existing box intentionally hides when there are no rows.
            expect.soft(!!panel.querySelector('[data-blueprint-box="true"]'), mode + ': blueprint box follows its actual rows for ' + entry.displayName).toBe(!!assembled.blueprint?.rows.length);
            if (assembled.buildCost) expect.soft(panel.textContent.includes(assembled.buildCost), mode + ': saved build cost remains visible for ' + entry.displayName).toBe(true);
            const labels = assembled.displaySources.filter((row) => !row.type.endsWith('-group')).map((row) => getSourceLabel(row, ui.t, ui.i18nData));
            // Positive checks prevent an empty panel from satisfying absence.
            for (const label of labels.slice(0, 5)) expect.soft(panel.textContent.includes(label), mode + ': acquisition text retained for ' + entry.displayName + ': ' + label).toBe(true);
            controlledPanels++;
          } else actualPanels++;
        }
      }
      console.log('[TASK-93] Sample ' + (index + 1) + ': ' + entry.displayName + ' (' + entry.uniqueName + '); original route rows=' + (entry.info.sources?.length || 0) + '; original recipe=' + !!entry.info.recipe);
    }
    expect.soft(actualPanels).toBe(34);
    expect.soft(controlledPanels).toBe(34);
    expect.soft(screen.errors.length, 'first errors: ' + JSON.stringify(screen.errors.slice(0, 5))).toBe(0);
    expect.soft(fs.readFileSync(inventoryPath).equals(inventoryBefore), 'owner inventory unchanged').toBe(true);
    console.log('[TASK-93] COMPLETE: 34 actual panels, 34 controlled regression panels, two generic recognizer cases, and one isolated route-ordering comparison.');
  } finally { await screen.close(); }
});

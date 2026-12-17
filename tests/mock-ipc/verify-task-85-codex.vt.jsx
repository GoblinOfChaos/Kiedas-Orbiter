// TASK-85: real Prime cards and their existing shrink/wrap rules.
// jsdom does not calculate geometry. This is NOT a pixel-clipping check.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());

// Independent expected label: remove only this set's leading name.
const labelFor = (set, part) => part.name.startsWith(set.name.trim() + ' ')
  ? part.name.slice(set.name.trim().length + 1).trim() : part.name;
const has = (element, classes, reason) => {
  for (const name of classes) expect(element.classList.contains(name), reason + ': ' + name).toBe(true);
};

function checkParts(grid, set) {
  expect(grid, set.name + ': part grid exists').toBeTruthy();
  has(grid, ['grid', 'gap-px'], set.name + ': grid and gap');
  expect(grid.style.gridTemplateColumns, set.name + ': columns wrap instead of forcing one row')
    .toBe('repeat(auto-fit, minmax(min(64px, 100%), 1fr))');
  expect(grid.children.length, set.name + ': every part including the final part is present').toBe(set.parts.length);
  for (const [index, part] of set.parts.entries()) {
    const cell = grid.children[index];
    has(cell, ['min-w-0', 'wrap-break-word', set.parts.length >= 5 ? 'p-1.5' : 'p-3'], part.name + ': shrinking cell and padding');
    expect(cell.classList.contains(set.parts.length >= 5 ? 'p-3' : 'p-1.5'), part.name + ': no conflicting padding').toBe(false);
    const label = cell.querySelector('p');
    expect(label?.textContent, part.name + ': complete label in the correct cell').toBe(labelFor(set, part));
    has(label, ['min-w-0', 'w-full', 'whitespace-normal', 'wrap-break-word'], part.name + ': label can wrap');
    expect(label.classList.contains('truncate'), part.name + ': label is not shortened').toBe(false);
    const imageBox = [...cell.children].find((child) => child.classList.contains('w-14'));
    expect(imageBox, part.name + ': image slot exists').toBeTruthy();
    has(imageBox, ['max-w-full'], part.name + ': image slot cannot force the cell wider');
  }
}

test('TASK-85: saved-data Prime cards retain every part and the existing shrink/wrap repair', async () => {
  const inventoryPath = path.join(DATA, 'data/user/inventory.json');
  const before = fs.readFileSync(inventoryPath);
  expect(JSON.parse(before.toString()), 'real saved inventory is readable').toBeTruthy();
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', 'cursor-style': 'system' }),
  }) });
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
  const { useUi } = await import('../../src/contexts/UiContext');
  const { default: PrimeSetCard } = await import('../../src/components/PrimeSetCard');
  let chosen = [];
  let catalogCount = 0;

  function SavedPrimeCards() {
    const ctx = useMonitoring();
    const { t } = useUi();
    const sets = Object.values(ctx.inventoryData?.primeSets ?? {});
    catalogCount = sets.length;
    // Cover each actual part count, choosing the longest combined labels for
    // that count. Never invent a six-part recipe or saved ownership amounts.
    const representatives = new Map();
    const weight = (set) => set.parts.reduce((sum, part) => sum + labelFor(set, part).length, 0);
    for (const set of sets) {
      if (!set.parts?.length) continue;
      const previous = representatives.get(set.parts.length);
      if (!previous || weight(set) > weight(previous)) representatives.set(set.parts.length, set);
    }
    chosen = [...representatives.values()].sort((a, b) => a.parts.length - b.parts.length);
    return <>{chosen.map((set) => <section key={set.name} data-task-parts={set.parts.length}>
      <PrimeSetCard set={set} primePrices={{}} isPriceLoading={false}
        dropIndex={ctx.dropIndex} exportData={ctx.exportData} uiPath={ctx.uiPath}
        resolveImgFallback={null} toggle={() => {}} t={t} />
    </section>)}</>;
  }

  const screen = await drawScreen(async () => ({ default: SavedPrimeCards }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && !chosen.length; attempt++) await wait(500);
    expect(rust.count('load_cached_inventory'), 'the app requested saved inventory').toBeGreaterThan(0);
    expect(catalogCount, 'actual saved-data Prime catalog loaded').toBeGreaterThan(0);
    expect(chosen.some((set) => set.parts.length < 5), 'ordinary padding branch covered').toBe(true);
    expect(chosen.some((set) => set.parts.length >= 5), 'crowded-card padding branch covered').toBe(true);
    for (const set of chosen) {
      const grid = screen.el.querySelector(`[data-task-parts="${set.parts.length}"] [style*="grid-template-columns"]`);
      checkParts(grid, set);
      console.log('[TASK-85] checked ' + set.name + ': ' + set.parts.length + ' complete part cells; last label: ' + labelFor(set, set.parts.at(-1)));
    }

    const crowded = chosen.find((set) => set.parts.length >= 5);
    const original = screen.el.querySelector(`[data-task-parts="${crowded.parts.length}"] [style*="grid-template-columns"]`);
    // Broken copies exist only in memory. These controls establish that the
    // check rejects reverting the repair, without touching the app's files.
    const brokenCopies = [
      ['old fixed columns', (grid) => { grid.style.gridTemplateColumns = `repeat(${crowded.parts.length}, 1fr)`; }],
      ['roomy padding restored', (grid) => { grid.lastElementChild.classList.replace('p-1.5', 'p-3'); }],
      ['cell cannot shrink', (grid) => { grid.lastElementChild.classList.remove('min-w-0'); }],
      ['label cannot wrap', (grid) => { grid.lastElementChild.querySelector('p').classList.remove('wrap-break-word'); }],
      ['image can force width', (grid) => { grid.lastElementChild.querySelector('.w-14').classList.remove('max-w-full'); }],
      ['last part missing', (grid) => { grid.lastElementChild.remove(); }],
    ];
    for (const [name, change] of brokenCopies) {
      const broken = original.cloneNode(true);
      change(broken);
      expect(broken.outerHTML, name + ': comparison actually changes the card').not.toBe(original.outerHTML);
      expect(() => checkParts(broken, crowded), name + ': removal is rejected').toThrow();
    }
    expect(screen.errors.length, 'no screen errors: ' + screen.errors.slice(0, 5).join('; ')).toBe(0);
    expect(fs.readFileSync(inventoryPath).equals(before), 'saved inventory is unchanged').toBe(true);
    console.log('[TASK-85] PASS: ' + catalogCount + ' real Prime sets considered, ' + chosen.length + ' distinct part counts checked; six broken-copy controls rejected.');
    console.log('[TASK-85] NOT PROVEN: actual cell positions, text clipping, or appearance at 900/1100/1400px. jsdom has no layout engine; no app, browser or build was started.');
  } finally { await screen.close(); }
});

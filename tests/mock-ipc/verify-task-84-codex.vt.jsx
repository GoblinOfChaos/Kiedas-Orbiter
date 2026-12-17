// TASK-84: actual Rivens controls and their narrow-width CSS contract.
// jsdom has no layout engine: this does NOT claim pixel-position proof.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

// Select the Preview screen whose existing repair is assigned by the card.
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true }));
mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');
afterEach(() => clearMocks());

function checkNarrowRules(css, rows) {
  // Unconditional rules govern the narrow layout. The later 760px container
  // rule is deliberately not treated as active by this check.
  const base = css.split('@container')[0];
  // Read the actual declarations directly: jsdom's CSS reader discarded the
  // valid unitless zero in `flex: 1 1 0` during the single permitted run.
  // Match each selector against the real controls, preserving rule order.
  const rules = [...base.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((block) => ({
    selector: block[1].trim(),
    declarations: new Map(block[2].split(';').filter((part) => part.includes(':')).map((part) => {
      const colon = part.indexOf(':');
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    })),
  }));
  const value = (element, property) => {
    let result = '';
    for (const rule of rules) {
      if (element.matches(rule.selector) && rule.declarations.has(property)) {
        result = rule.declarations.get(property);
      }
    }
    return result;
  };
  for (const row of rows) {
    const icon = row.children[0];
    const buttons = row.children[1];
    expect(row.classList.contains('flex'), 'icon and buttons share a horizontal flex row').toBe(true);
    expect(value(row, 'flex-wrap'), 'icon must never wrap above its buttons').toBe('nowrap');
    expect(value(row, 'min-width'), 'outer row can shrink').toBe('0');
    expect(value(row, 'height'), 'row can grow to contain wrapped buttons').toBe('auto');
    expect(value(icon, 'flex'), 'icon keeps its size beside the buttons').toBe('0 0 auto');
    expect(value(icon, 'align-self'), 'icon stays beside the first button line').toBe('flex-start');
    expect(buttons.classList.contains('flex'), 'button group uses the wrapping rule').toBe(true);
    expect(value(buttons, 'flex'), 'button group can shrink into remaining space').toBe('1 1 0');
    expect(value(buttons, 'min-width'), 'button group may shrink below its text width').toBe('0');
    expect(value(buttons, 'flex-wrap'), 'buttons may wrap inside their own group').toBe('wrap');
  }
}

test('TASK-84: saved-data Rivens controls keep the icon beside a shrinking, wrapping button group', async () => {
  const inventoryPath = path.join(DATA, 'data/user/inventory.json');
  const inventoryBefore = fs.readFileSync(inventoryPath);
  expect(JSON.parse(inventoryBefore.toString()), 'real saved inventory is valid').toBeTruthy();
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', 'cursor-style': 'system' }),
  }) });
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext');
  const { default: Rivens } = await import('../../src/screens/Rivens');
  let loadedInventory;
  function SavedRivens() {
    loadedInventory = useMonitoring().inventoryData;
    return <Rivens />;
  }
  const screen = await drawScreen(async () => ({ default: SavedRivens }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && !loadedInventory; attempt++) await wait(500);
    expect(loadedInventory, 'the actual screen received the saved player data').toBeTruthy();
    expect(rust.count('load_cached_inventory'), 'saved inventory was actually requested').toBeGreaterThan(0);
    const layout = screen.el.querySelector('[data-preview-rivens-layout]');
    expect(layout, 'actual Preview layout is enabled').toBeTruthy();
    expect(layout.style.containerType).toBe('inline-size');
    const header = layout.querySelector('[data-preview-rivens-header]');
    expect(header, 'the previously missed Rivens header is explicitly located').toBeTruthy();
    const rows = ['state', 'sort'].map((name) => {
      const matches = header.querySelectorAll(`[data-preview-rivens-${name}]`);
      expect(matches, name + ': one actual control row').toHaveLength(1);
      const row = matches[0];
      expect([...row.children].map((child) => child.tagName.toLowerCase()), name + ': icon and button group are direct siblings').toEqual(['svg', 'div']);
      expect(row.children[1].querySelectorAll(':scope > button'), name + ': all four actual controls are present').toHaveLength(4);
      for (const button of row.children[1].children) expect(button.textContent.trim()).not.toBe('');
      return row;
    });
    const css = [...layout.querySelectorAll('style')].map((style) => style.textContent).join('\n');
    checkNarrowRules(css, rows);

    // In-memory variants demonstrate sensitivity without changing app files.
    for (const [name, broken] of [
      ['outer row wraps', css.replace('flex-wrap: nowrap;', 'flex-wrap: wrap;')],
      ['button group cannot shrink', css.replace('flex: 1 1 0;', 'flex: 0 0 auto;')],
      ['button group cannot wrap', css.replace('flex-wrap: wrap;', 'flex-wrap: nowrap;')],
      ['icon may shrink', css.replace('flex: 0 0 auto;', 'flex: 1 1 0;')],
    ]) {
      expect(broken, name + ': variant really changed the supplied rules').not.toBe(css);
      expect(() => checkNarrowRules(broken, rows), name + ': check rejects removal of the repair').toThrow();
    }
    expect(screen.errors).toEqual([]);
    expect(fs.readFileSync(inventoryPath).equals(inventoryBefore), 'saved inventory remains unchanged').toBe(true);
    console.log('[TASK-84] PASS: actual saved-data Preview header found; both icon/button structures and narrow-width rules checked; four removed-repair variants rejected.');
    console.log('[TASK-84] NOT PROVEN: pixel positions, overflow and appearance at 900/700px; jsdom does not calculate layout. No app, browser window or build was started.');
  } finally { await screen.close(); }
});

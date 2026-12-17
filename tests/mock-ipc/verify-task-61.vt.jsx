// TASK-61: exercise the actual five-era picker, without opening a window.
// jsdom has no layout engine: heights below are controlled inputs, NOT screen measurements.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { test, expect, afterEach, vi } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

const DATA = process.env.HEADLESS_DATA_ROOT || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview');

let root;
let host;
afterEach(async () => {
  if (root) await React.act(async () => root.unmount());
  host?.remove();
  root = null;
  host = null;
  clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function ownedRelicsByEra() {
  // Read only; no cached copy and no fallback to invented relic names.
  const inventory = JSON.parse(fs.readFileSync(path.join(DATA, 'data/user/inventory.json'), 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(path.join(DATA, 'data/export/ExportRelics.json'), 'utf8'));
  // Match RELIC_ERA_ORDER in MonitoringContext.jsx:1250, not every group in the catalog.
  // The saved catalog also includes Vanguard, which this picker does not request.
  const eras = ['Lith', 'Meso', 'Neo', 'Axi', 'Requiem'];
  return eras.map((era) => {
    const candidates = (inventory.MiscItems || [])
      .filter((item) => item.ItemCount > 0 && catalog[item.ItemType]?.era === era)
      .map((item) => catalog[item.ItemType])
      .filter((entry) => typeof entry.category === 'string' && entry.category.length > 0)
      .map((entry) => `${entry.era} ${entry.category}`)
      .sort((a, b) => b.length - a.length || a.localeCompare(b));
    expect(candidates.length, `saved inventory needs an owned relic for ${era}`).toBeGreaterThan(0);
    return { era, name: candidates[0] };
  });
}

test.each(['en', 'de'])('TASK-61: five-era picker fits changing content in %s (controlled heights)', async (locale) => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // Install fake desktop answers BEFORE importing app modules: settings listens on import.
  // This follows kit.jsx's fake-answer pattern, without its early app imports.
  mockWindows('main');
  const calls = [];
  mockIPC(async (cmd, args) => { calls.push({ cmd, args }); return null; }, { shouldMockEvents: true });
  const ipc = {
    count: (cmd) => calls.filter((call) => call.cmd === cmd).length,
    last: (cmd) => calls.filter((call) => call.cmd === cmd).at(-1),
  };
  const { UiContext } = await import('../../src/contexts/UiContext');
  const { default: RelicPickerOverlay } = await import('../../src/components/overlays/RelicPickerOverlay');
  const owned = ownedRelicsByEra();
  const strings = JSON.parse(fs.readFileSync(new URL('file://' + process.cwd() + `/../../src/lib/i18n/${locale}.json`), 'utf8')).ui;
  const t = (key, params = {}) => Object.entries(params).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), strings[key] ?? key,
  );
  const frames = new Map();
  let nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal('cancelAnimationFrame', (id) => frames.delete(id));
  let measuredHeight;
  const measuredElements = [];
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function () {
    measuredElements.push(this);
    return this === host.firstElementChild ? measuredHeight : 0;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => {
    root.render(<UiContext.Provider value={{ t }}><RelicPickerOverlay /></UiContext.Provider>);
  });
  expect(ipc.count('resize_overlay_window')).toBe(0);

  for (const height of [475.2, 720.1, 260.2]) {
    measuredHeight = height;
    // Display-only sample values, not prices, odds, missing ownership, or a ranking calculation.
    // Actual names and era membership come from the saved inventory and game catalog above.
    const payload = { by_era: owned.map(({ era, name }) => ({
      era, ducat: { name, value: 1 }, plat: { name, value: 1 }, missing: { name, count: 2 },
    })) };
    const before = ipc.count('resize_overlay_window');
    await React.act(async () => { await emit('relic-picker-data', payload); });
    const container = host.firstElementChild;
    expect(container, 'five-era content must exist before measuring').toBeTruthy();
    expect(container.classList.contains('min-h-0'), 'content must be allowed to shrink').toBe(true);
    expect(container.classList.contains('h-full'), 'height must follow content rather than the old window').toBe(false);
    expect(container.firstElementChild.classList.contains('flex-1'), 'padding holder must not stretch to the old window').toBe(false);
    const grid = container.querySelector('[style*="grid-template-columns"]');
    expect(grid.children).toHaveLength(4 + 5 * 4);
    for (const { era, name } of owned) {
      expect([...grid.children].some((cell) => cell.textContent === era)).toBe(true);
      expect([...grid.querySelectorAll('.truncate')].filter((cell) => cell.textContent === name)).toHaveLength(3);
    }
    expect(container.textContent).toContain(t('relic_picker.recommendations'));
    expect(container.textContent).toContain(t('relic_picker.parts_other', { count: 2 }));
    expect(container.textContent).not.toContain('relic_picker.');
    expect(frames.size, 'each changed payload must schedule a content measurement').toBe(1);
    expect(ipc.count('resize_overlay_window'), 'resize must wait until content is ready').toBe(before);
    await React.act(async () => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(0));
    });
    expect(measuredElements.at(-1), 'measure the mounted five-era outer container').toBe(container);
    expect(ipc.count('resize_overlay_window')).toBe(before + 1);
    expect(ipc.last('resize_overlay_window').args).toEqual({
      label: 'overlay-relic-picker', width: 620, height: Math.ceil(height),
    });
    console.log(`[TASK-61 ${locale}] five eras, 15 populated cells; supplied height ${height}; requested height ${ipc.last('resize_overlay_window').args.height}`);
  }
  // Removing content must cancel its queued measurement rather than resize an absent picker.
  await React.act(async () => { await emit('relic-picker-data', { by_era: owned.map(({ era }) => ({ era })) }); });
  expect(frames.size).toBe(1);
  const beforeClose = ipc.count('resize_overlay_window');
  await React.act(async () => { await emit('relic-picker-closed'); });
  expect(host.childElementCount).toBe(0);
  expect(frames.size).toBe(0);
  expect(ipc.count('resize_overlay_window')).toBe(beforeClose);
  console.log(`[TASK-61 ${locale}] COMPLETED: sizing, growth, shrinkage, all rows, wording, and cancellation checked; real pixel layout remains unproven.`);
});

// TASK-3: replay the exact saved picker event; never invent replacement game data.
// jsdom cannot measure pixels. Controlled scrollHeight inputs check the resize
// request, including the whole outer container; actual on-screen fit is unproven.
import fs from 'node:fs';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { test, expect, afterEach, vi } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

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

test('TASK-3: the saved five-era picker requests room for every row and padding', async () => {
  // The oldest logs are deleted after 7 days, so use the newest saved five-era picker payload that is still there.
  const logDir = '/home/jedwards/.local/share/kiedas-orbiter-preview/data/user/logs';
  const logs = fs.readdirSync(logDir).filter((name) => /^app-2026-\d\d-\d\d\.log$/.test(name)).sort().reverse();
  let payload = null;
  for (const name of logs) {
    for (const line of fs.readFileSync(logDir + '/' + name, 'utf8').split(/\r?\n/)) {
      const match = line.match(/Event: relic-picker-data, Payload: (\{.*\})\s*$/);
      if (!match) continue;
      const candidate = JSON.parse(match[1]);
      if (Array.isArray(candidate.by_era) && candidate.by_era.length === 5) { payload = candidate; break; }
    }
    if (payload) break;
  }
  expect(payload, 'a saved five-era relic-picker-data event exists in the logs').toBeTruthy();
  expect(payload.by_era).toHaveLength(5);
  expect(payload.by_era.map((row) => row.era).join(',')).toBe('Lith,Meso,Neo,Axi,Requiem');

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // Install fake desktop replies before loading the real picker, as in the kit.
  mockWindows('main');
  const requests = [];
  mockIPC(async (cmd, args) => {
    if (cmd === 'resize_overlay_window') requests.push(args);
    return null;
  }, { shouldMockEvents: true });
  const { UiContext } = await import('../../src/contexts/UiContext');
  const { default: Picker } = await import('../../src/components/overlays/RelicPickerOverlay');
  const strings = JSON.parse(fs.readFileSync(new URL('file://' + process.cwd() + '/../../src/lib/i18n/en.json'), 'utf8')).ui;
  const t = (key, params = {}) => Object.entries(params).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), strings[key] ?? key,
  );
  const frames = new Map();
  let frameId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback) => { frames.set(++frameId, callback); return frameId; });
  vi.stubGlobal('cancelAnimationFrame', (id) => frames.delete(id));
  // Supplied test geometry, not a claim about game data or measured pixels:
  // five rows, a heading area, four gaps, and padding on both wrappers.
  let contentHeight;
  const measured = [];
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function () {
    measured.push(this);
    return this === host?.firstElementChild ? contentHeight : 0;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => { root.render(<UiContext.Provider value={{ t }}><Picker /></UiContext.Provider>); });
  expect(requests).toHaveLength(0);

  for (const rowHeight of [64, 96]) {
    contentHeight = 5 * rowHeight + 64 + 4 * 8 + 2 * 16 + 2 * 20 + 2 + 0.25;
    const before = requests.length;
    await React.act(async () => { await emit('relic-picker-data', structuredClone(payload)); });
    const container = host.firstElementChild;
    const grid = container.querySelector('[style*="grid-template-columns"]');
    expect(grid, 'the real five-era picker must be drawn').toBeTruthy();
    expect(grid.children).toHaveLength(4 + 5 * 4);
    payload.by_era.forEach((row, index) => {
      expect(grid.children[4 + index * 4].textContent).toBe(row.era);
      ['ducat', 'plat', 'missing'].forEach((key, column) => {
        expect(grid.children[5 + index * 4 + column].textContent).toContain(row[key]?.name ?? '—');
      });
    });
    expect(container.classList.contains('h-full'), 'content must not be limited to the old window height').toBe(false);
    expect(container.firstElementChild.classList.contains('p-4'), 'outer padding is included').toBe(true);
    expect(grid.parentElement.classList.contains('p-5'), 'inner padding is included').toBe(true);
    expect(requests).toHaveLength(before);
    await React.act(async () => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(0));
    });
    // Removing the height adjustment fails this assertion: no request exists.
    expect(requests, 'five-era content must cause a window-height request').toHaveLength(before + 1);
    expect(measured.at(-1), 'measure the whole picker, including both padded wrappers').toBe(container);
    expect(requests.at(-1).label).toBe('overlay-relic-picker');
    expect(requests.at(-1).width).toBe(620);
    expect(requests.at(-1).height).toBeGreaterThanOrEqual(Math.ceil(contentHeight));
  }
  console.log(`TASK-3: eras=5; controlled-height cases=2; height requests=${requests.length}; measured-pixel cases=0`);
});

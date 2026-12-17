// TASK-101: check the existing row identifiers, using saved data read only.
// No browser, app, build, network access, or saved-data writes.
import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task-101-check' }));
mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
window.AudioContext ??= class { async suspend() {} };
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');
const { MonitoringContext, useMonitoring } = await import('../../src/contexts/MonitoringContext');
const { default: Inventory } = await import('../../src/screens/Inventory');
const { default: Mods } = await import('../../src/screens/Mods');
afterEach(() => { clearMocks(); vi.restoreAllMocks(); });

function repeats(rows, keyFor) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(keyFor(row));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.entries()].filter(([, entries]) => entries.length > 1);
}

// Read the expressions actually used on the app's rows, rather than copying
// the repaired formula into the test. Removing the repair changes this check.
function rowExpressions(screen, variable) {
  const sourcePath = [process.cwd(), path.resolve(process.cwd(), '../..')]
    .map((root) => path.join(root, 'src/screens', `${screen}.jsx`)).find((file) => fs.existsSync(file));
  expect(Boolean(sourcePath), screen + ': app source file exists').toBe(true);
  const source = fs.readFileSync(sourcePath, 'utf8');
  return [...source.matchAll(/key=\{(`[^`]+`)\}/g)]
    .map((match) => ({ expression: match[1], line: source.slice(0, match.index).split('\n').length }))
    .filter(({ expression }) => expression.includes(`${variable}.unique_name`));
}

function keysFor(expression, rows, firstRow = 0) {
  const key = new Function('item', 'set', 'mod', 'idx', 'i', 'firstRow', 'currentColumns', 'windowMetrics', `return ${expression};`);
  return rows.map((row, index) => String(key(row, row, row, index, index, firstRow, 3, { columns: 3 })));
}

function checkKeys(expression, rows, label) {
  for (const offset of [0, 7]) {
    const keys = keysFor(expression, rows, offset);
    expect.soft(new Set(keys).size, label + ': every row has a distinct identifier at offset ' + offset).toBe(rows.length);
  }
}

const describe = ([id, entries]) => ({ id, rows: entries.length,
  items: entries.slice(0, 5).map(({ name, rank, category }) => ({ name, rank, category })) });
const click = async (button) => {
  expect(Boolean(button), 'requested screen control exists').toBe(true);
  await React.act(async () => button.click());
};

test('TASK-101: saved Inventory and Mods rows have distinct identifiers; both views avoid duplicate warnings and reject removal of the repair', async () => {
  const inventoryPath = path.join(DATA, 'data/user/inventory.json');
  const originalInventory = fs.readFileSync(inventoryPath);
  expect(Boolean(JSON.parse(originalInventory.toString())), 'real saved inventory is readable').toBe(true);
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', 'cursor-style': 'system' }),
  }) });
  const warnings = [];
  let phase = 'saved data';
  for (const method of ['error', 'warn']) {
    const original = console[method].bind(console);
    vi.spyOn(console, method).mockImplementation((...args) => {
      const message = args.map(String).join(' ');
      if (/same key|unique ["']?key|duplicate.?key/i.test(message)) {
        // Bounded output, even if an old repair produces many warnings.
        if (warnings.length < 20) warnings.push({ phase, message: message.slice(0, 900) });
      } else original(...args);
    });
  }
  let context, select;
  function SavedScreens() {
    context = useMonitoring();
    const [choice, setChoice] = useState({ screen: 'Inventory' });
    select = setChoice;
    if (!context.inventoryData || !context.exportData) return <p>Waiting for saved data</p>;
    if (choice.control) return <section data-task-control>{choice.rows.map((row) =>
      <p key={row.unique_name}>{row.name}</p>)}</section>;
    const value = choice.rows ? { ...context, inventoryData: { ...context.inventoryData,
      all: choice.rows, mods_catalog: choice.rows } } : context;
    return <MonitoringContext.Provider value={value}>
      {choice.screen === 'Inventory' ? <Inventory key={choice.id || 'inventory'} /> : <Mods key={choice.id || 'mods'} />}
    </MonitoringContext.Provider>;
  }

  const screen = await drawScreen(async () => ({ default: SavedScreens }), { settleMs: 800 });
  try {
    for (let attempt = 0; attempt < 60 && !screen.el.querySelector('[data-inventory-row-grid]'); attempt++) await wait(500);
    expect(Boolean(context.inventoryData?.all?.length), 'saved inventory finished loading').toBe(true);
    expect(rust.count('load_cached_inventory'), 'real player file was requested').toBeGreaterThan(0);
    expect(rust.count('load_all_exports'), 'real saved game exports were requested').toBeGreaterThan(0);
    const data = context.inventoryData;
    const inventoryRows = data.all.filter((row) => row.category !== 'rivens' && row.category !== 'Arcanes');
    const modRows = (data.mods_catalog ?? data.mods ?? []).filter((row) => !row._isSticker);
    const inventoryRepeats = repeats(inventoryRows, (row) => row.unique_name);
    const modRepeats = repeats(modRows, (row) => `${row.unique_name}_${row.rank}`);
    console.log('[TASK-101 saved repeats] ' + JSON.stringify({
      inventoryRows: inventoryRows.length, inventoryRepeatedIds: inventoryRepeats.length,
      inventoryExamples: inventoryRepeats.slice(0, 5).map(describe),
      modRows: modRows.length, modsRepeatedIdAndRank: modRepeats.length,
      modsExamples: modRepeats.slice(0, 5).map(describe),
    }));

    const inventoryKeys = rowExpressions('Inventory', 'item');
    const setKeys = rowExpressions('Inventory', 'set');
    const modKeys = rowExpressions('Mods', 'mod');
    expect(inventoryKeys.length, 'general grid, list, Arcanes and Ayatan row expressions found').toBe(4);
    expect(setKeys.length, 'Prime set row expression found').toBe(1);
    expect(modKeys.length, 'Mods grid and list row expressions found').toBe(2);
    // Test every saved row in each direct inventory bucket too. This includes
    // off-screen rows, so list windowing cannot conceal a duplicate identifier.
    const buckets = Object.entries(data).filter(([, value]) => Array.isArray(value)
      && value.length && value.every((row) => row && typeof row === 'object' && 'unique_name' in row));
    buckets.push(['combined parts', [...(data.parts ?? []), ...(data.prime_parts ?? [])]]);
    for (const { expression, line } of inventoryKeys) {
      for (const [name, rows] of buckets) checkKeys(expression, rows, `Inventory:${line} ${name}`);
    }
    for (const { expression, line } of setKeys) checkKeys(expression, Object.values(data.primeSets ?? {}), `Inventory:${line} Prime sets`);
    for (const { expression, line } of modKeys) checkKeys(expression, modRows, `Mods:${line}`);

    // Use a genuine repeated saved identifier when available. If a current
    // catalog has no collision, repeat one real record in memory as an
    // explicitly controlled regression case; no game facts are invented.
    const inventoryPair = inventoryRepeats[0]?.[1].slice(0, 2) || [inventoryRows[0], inventoryRows[0]];
    const modPair = modRepeats[0]?.[1].slice(0, 2) || [modRows[0], modRows[0]];
    for (const [entries, rows, suffix] of [
      [inventoryKeys, inventoryPair, /_\$\{firstRow \* currentColumns \+ idx\}/g],
      [modKeys, modPair, /_\$\{firstRow \* windowMetrics.columns \+ i\}/g],
    ]) {
      for (const { expression } of entries) {
        const old = expression.replace(suffix, '');
        expect(old !== expression, 'the positional repair is found for the removal control').toBe(true);
        expect(new Set(keysFor(old, rows)).size, 'removing the repair recreates colliding identifiers').toBeLessThan(rows.length);
        checkKeys(expression, rows, 'controlled repeated saved item');
      }
    }

    async function show(choice, label) {
      phase = label;
      await React.act(async () => select(choice));
      await wait(150);
    }
    async function checkView(name, mode) {
      const selector = name === 'Inventory' ? '[data-inventory-row-grid]' : '[role="button"][aria-label]';
      const root = screen.el.querySelector(selector);
      expect.soft(Boolean(root), `${phase}: ${mode} has actual item rows`).toBe(true);
      expect.soft(screen.errors.length, 'first errors: ' + JSON.stringify(screen.errors.slice(0, 5))).toBe(0);
    }
    for (const name of ['Inventory', 'Mods']) {
      await show({ screen: name }, name + ' saved grid');
      await checkView(name, 'grid');
      await click([...screen.el.querySelectorAll('button[title]')].find((button) => /list/i.test(button.title)));
      phase = name + ' saved list';
      await checkView(name, 'list');
      const rows = name === 'Inventory' ? inventoryPair : modPair;
      await show({ screen: name, rows, id: name + '-collision' }, name + ' repeated-record grid');
      await checkView(name, 'grid');
      const displayed = name === 'Inventory'
        ? screen.el.querySelector('[data-inventory-row-grid]')?.children.length
        : screen.el.querySelectorAll('[data-preview-mod-card]').length;
      expect.soft(displayed, name + ': both repeated records actually drawn').toBe(2);
      await click([...screen.el.querySelectorAll('button[title]')].find((button) => /list/i.test(button.title)));
      phase = name + ' repeated-record list';
      await checkView(name, 'list');
    }
    expect.soft(warnings.length, 'first duplicate warnings: ' + JSON.stringify(warnings.slice(0, 5))).toBe(0);
    console.log('[TASK-101 screens] Checked Inventory and Mods, saved and repeated-record inputs, grid and list: 8 views. Warnings=' + warnings.length);

    // Prove the console check itself detects the exact historical failure.
    const beforeControl = warnings.length;
    await show({ control: true, rows: inventoryPair }, 'old identifier control');
    expect.soft(warnings.length, 'the same warning capture rejects identifiers without the repair').toBeGreaterThan(beforeControl);
    console.log('[TASK-101 removal control] ' + JSON.stringify(warnings.slice(beforeControl, beforeControl + 1)));
    expect.soft(fs.readFileSync(inventoryPath).equals(originalInventory), 'saved inventory is unchanged').toBe(true);
    console.log('[TASK-101 limits] Real installed app, Chrome, scrolling appearance, and the exact historical warning items are NOT PROVEN. Mods repeated-record case is ' + (modRepeats.length ? 'from current saved catalog collisions.' : 'a deliberate in-memory repeat; current saved catalog has no repeated id/rank.'));
  } finally { await screen.close(); }
});

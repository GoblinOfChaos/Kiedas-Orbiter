import fs from 'node:fs';
import path from 'node:path';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs';
import { parseInventory } from '../../src/lib/inventoryParser.js';
import { compareTextBase } from '../../src/lib/textCompare.js';
import { getScrollKeyTarget, getVirtualScrollMaximum, getVirtualScrollModel,
  getVirtualRowWindow, settleScrollJump } from '../../src/lib/inventoryScroll.js';

// No screen, browser or build: execute Inventory's actual keyboard callback.
// Sizes below are controlled test measurements, not claims about desktop layout.
const source = fs.readFileSync(new URL('../../src/screens/Inventory.jsx', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const reactRequire = createRequire(require.resolve('@vitejs/plugin-react'));
const { parse } = reactRequire('@babel/parser');
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
let keyboardEffect;
const roots = [];
function visit(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'CallExpression' && node.callee?.name === 'useEffect') {
    const callback = node.arguments[0];
    const text = source.slice(callback.start, callback.end);
    if (text.includes('const handleListKeyDown =')) keyboardEffect = text;
  }
  if (node.type === 'JSXOpeningElement' && node.attributes.some((a) => a.name?.name === 'data-inventory-list-root')) roots.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') visit(value);
  }
}
visit(ast);

const cases = [
  { name: 'general grid', tab: 'all', mode: 'grid', stride: 184, columns: [1, 4] },
  { name: 'Prime Sets', tab: 'prime_parts', mode: 'grid', stride: 320, columns: [1, 2] },
  { name: 'Parts grid', tab: 'parts', mode: 'grid', stride: 184, columns: [1, 4] },
  { name: 'general list', tab: 'all', mode: 'list', stride: 58, columns: [1] },
  { name: 'Parts list', tab: 'parts', mode: 'list', stride: 58, columns: [1] },
];
// Register checks before loading data: an unfinished data load must never
// turn into a successful file with zero checks executed.
before(async () => {
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR;
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'));
  const harness = await loadRealHarness({ dataDir, locale: 'en' });
  const inventory = parseInventory(raw, harness.exportsBundle, harness.dict, 'en', null);
  for (const entry of cases) {
    entry.items = entry.tab === 'parts' ? [...inventory.parts, ...inventory.prime_parts]
      : entry.tab === 'prime_parts' ? Object.values(inventory.primeSets)
      : inventory.all.filter((item) => item.category !== 'rivens' && item.category !== 'Arcanes');
  }
});

function keyboard({ items, stride, columns, tab, mode, permanentlyShort = false }) {
  assert.ok(keyboardEffect, 'Inventory must install keyboard handling');
  const rootOffset = 120;
  const viewport = 600;
  const rowCount = Math.ceil(items.length / columns);
  let measuredLastRow = stride;
  const modelRef = { current: getVirtualScrollModel({ itemCount: items.length, columns,
    rowStride: stride, rowStrides: new Map(), bottomPadding: 16 }) };
  const fullHeight = () => rootOffset + (rowCount - 1) * stride + measuredLastRow + 16;
  let availableHeight = Math.min(6800, fullHeight() - stride);
  const initialMaximum = availableHeight - viewport;
  const callbacks = [];
  const logs = [];
  const listeners = new Map();
  const requests = [];
  const classes = new Set();
  const container = {
    scrollTop: 0,
    get scrollHeight() { return availableHeight; },
    clientHeight: viewport,
    getBoundingClientRect: () => ({ top: 40 }),
    scrollTo({ top }) {
      requests.push(top);
      this.scrollTop = Math.max(0, Math.min(top, availableHeight - viewport));
    },
    getAttribute: () => null,
    removeAttribute() {},
    classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    focus() {},
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: (name) => listeners.delete(name),
  };
  const root = {
    style: { get height() { return `${modelRef.current.rootHeight}px`; } },
    getBoundingClientRect: () => ({ top: 40 + rootOffset - container.scrollTop, height: modelRef.current.rootHeight }),
  };
  const jumping = { current: false };
  const environment = {
    pageScrollRef: { current: container }, virtualRootRef: { current: root }, scrollModelRef: modelRef,
    jumpInProgressRef: jumping, activeTabRef: { current: tab }, viewModeRef: { current: mode },
    getScrollKeyTarget, getVirtualScrollMaximum, settleScrollJump,
    requestAnimationFrame: (callback) => callbacks.push(callback),
    logEvent: (name, payload) => logs.push({ name, ...payload }), document: { activeElement: null },
  };
  const cleanup = Function(...Object.keys(environment), `return (${keyboardEffect})()`)(...Object.values(environment));
  return {
    container, modelRef, requests, logs, jumping, initialMaximum, rootOffset,
    maximum: () => fullHeight() - viewport,
    async press(key, { target = container, shiftKey = false } = {}) {
      let prevented = false;
      listeners.get('keydown')({ key, target, shiftKey, preventDefault() { prevented = true; } });
      for (let frame = 0; callbacks.length && frame < 12; frame += 1) {
        if (!permanentlyShort && key === 'End') {
          // The first frame expands the short scroll area; the next reveals
          // a taller final row. Both changes must be followed by another jump.
          if (frame === 1) {
            measuredLastRow = stride + 72.5;
            modelRef.current = getVirtualScrollModel({ itemCount: items.length, columns,
              rowStride: stride, rowStrides: new Map([[rowCount - 1, measuredLastRow]]), bottomPadding: 16 });
          }
          availableHeight = fullHeight();
        }
        callbacks.shift()();
      }
      assert.equal(callbacks.length, 0, 'jump must finish within a bounded number of frames');
      await Promise.resolve();
      return prevented;
    },
    cleanup,
  };
}

test('all three Inventory list holders preserve the full requested height', () => {
  assert.equal(roots.length, 3);
  for (const root of roots) {
    const classes = root.attributes.find((a) => a.name?.name === 'className')?.value?.value;
    assert.ok(classes?.split(/\s+/).includes('shrink-0'), 'list holder must resist being squeezed shorter');
    const style = root.attributes.find((a) => a.name?.name === 'style');
    assert.match(source.slice(style.start, style.end), /virtualRootHeight/);
  }
});

for (const entry of cases) {
  for (const columns of entry.columns) {
    test(`${entry.name}, ${columns} column(s): End includes the true final item after height changes; Home returns to top`, async () => {
      const items = [...entry.items].sort((a, b) => entry.tab === 'parts'
        ? compareTextBase(a.parent_name, b.parent_name) || compareTextBase(a.name, b.name)
        : compareTextBase(a.name, b.name));
      assert.ok(items.length > columns * 2, 'real saved data must provide several rows');
      const screen = keyboard({ ...entry, items, columns });
      try {
        assert.equal(await screen.press('End'), true);
        assert.equal(screen.requests[0], screen.rootOffset + Math.ceil(items.length / columns) * entry.stride + 16 - 600,
          'first target must use the whole collection rather than the initially short scroll area');
        assert.ok(screen.requests[0] > screen.initialMaximum);
        assert.equal(screen.container.scrollTop, screen.maximum(), 'End follows the later height change too');
        const visible = getVirtualRowWindow(screen.modelRef.current, {
          scrollTop: screen.container.scrollTop - screen.rootOffset, viewportHeight: 600,
        });
        const shown = items.slice(visible.firstRow * columns, visible.lastRow * columns);
        assert.ok(shown.includes(items.at(-1)), 'the actual final saved-data item must be in the visible rows');
        assert.equal(visible.lastRow, Math.ceil(items.length / columns));
        const oldWindow = getVirtualRowWindow(screen.modelRef.current, {
          scrollTop: screen.initialMaximum - screen.rootOffset, viewportHeight: 600,
        });
        assert.ok(oldWindow.lastRow < visible.lastRow, 'the old short-height jump would miss the end in this same example');
        const log = screen.logs.find((event) => event.name === 'inventory.scroll.key_jump');
        assert.equal(log?.ok, true);
        assert.ok(log.passes >= 3 && log.passes <= 6, 'height changes require repeated, bounded attempts');
        assert.equal(screen.jumping.current, false);
        assert.equal(await screen.press('Home'), true);
        assert.equal(screen.container.scrollTop, 0);
        assert.equal(screen.logs.at(-1).ok, true);
        console.log(`${entry.name}: ${items.length} real items, ${columns} columns; final=${items.at(-1).name}; End=${log.final_scroll_top}; passes=${log.passes}; Home=0`);
      } finally { screen.cleanup(); }
    });
  }
}

test('page and space keys still work, and typing in a search field does not jump the list', async () => {
  const screen = keyboard({ ...cases[0], columns: 1 });
  try {
    for (const [key, shiftKey, expected] of [['PageDown', false, 600], [' ', false, 1200],
      [' ', true, 600], ['PageUp', false, 0]]) {
      assert.equal(await screen.press(key, { shiftKey }), true);
      assert.equal(screen.container.scrollTop, expected);
    }
    const before = screen.requests.length;
    assert.equal(await screen.press('End', { target: { closest: () => ({}) } }), false);
    assert.equal(await screen.press('ArrowDown'), false);
    assert.equal(screen.requests.length, before);
  } finally { screen.cleanup(); }
});

test('a permanently short scroll area is reported as incomplete, rather than silently accepted', async () => {
  const screen = keyboard({ ...cases[0], columns: 1, permanentlyShort: true });
  try {
    await screen.press('End');
    const warning = screen.logs.find((event) => event.name === 'inventory.scroll.key_jump_incomplete');
    assert.equal(warning?.ok, false);
    assert.ok(warning.final_scroll_top < warning.model_maximum);
    assert.ok(warning.passes <= 6);
    assert.equal(screen.jumping.current, false);
  } finally { screen.cleanup(); }
});

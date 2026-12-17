import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SHORT_WINDOW_HEIGHT, startsCollapsed } from '../../src/lib/shortWindow.js';

test('filter panels start collapsed only for positive short window heights', () => {
  assert.equal(SHORT_WINDOW_HEIGHT, 640);
  for (const height of [530, 639]) assert.equal(startsCollapsed(height), true, String(height));
  for (const height of [640, 900, undefined, NaN, 0]) assert.equal(startsCollapsed(height), false, String(height));
});

test('PageLayout uses the short window decision and exposes the panel status', async () => {
  const source = await readFile(new URL('../../src/components/UI.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\[panelCollapsed,\s*setPanelCollapsed\]\s*=\s*useState\(false\)/);
  assert.match(source, /startsCollapsed\(/);
  assert.match(source, /data-filter-panel-collapsed=/);
});

test('Inventory keeps its currency row visible when the Filters panel is closed', async () => {
  const ui = await readFile(new URL('../../src/components/UI.jsx', import.meta.url), 'utf8');
  const inventory = await readFile(new URL('../../src/screens/Inventory.jsx', import.meta.url), 'utf8');
  const layout = await readFile(new URL('../../src/components/PreviewInventoryLayout.jsx', import.meta.url), 'utf8');
  assert.match(ui, /pinnedStrip/);
  assert.match(ui, /\(headerPanel && !panelCollapsed\) \|\| pinnedStrip/);
  assert.match(inventory, /pinnedStrip:\s*IS_PREVIEW/);
  assert.match(inventory, /statsPinned/);
  assert.match(layout, /export function PreviewInventoryStats/);
});

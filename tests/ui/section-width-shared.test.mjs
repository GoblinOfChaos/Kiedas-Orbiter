import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { observeSectionWidth } from '../../src/lib/useSectionWidth.js';

test('shared measurement reports the initial width and changes', () => {
  let notify, disconnected = false;
  class FakeObserver { constructor(cb) { notify = cb; } observe(element) { assert.equal(element, section); } disconnect() { disconnected = true; } }
  const section = { clientWidth: 320 }, widths = [];
  const stop = observeSectionWidth(section, width => widths.push(width), { Observer: FakeObserver });
  section.clientWidth = 480; notify(); stop();
  assert.equal(widths.join(','), '320,480'); assert.equal(disconnected, true);
});

test('the seven screens use shared section measurement and inventory names the widths', () => {
  for (const name of ['Mods', 'Relics', 'Rivens', 'Cosmetics']) {
    const wrapper = readFileSync(`src/components/Preview${name}Layout.jsx`, 'utf8');
    assert.match(wrapper, /useSectionWidth\(/); assert.doesNotMatch(wrapper, /new ResizeObserver/);
    assert.match(readFileSync(`src/screens/${name}.jsx`, 'utf8'), new RegExp(`Preview${name}Layout`));
  }
  for (const name of ['Foundry', 'Inventory', 'FarmingTargets']) assert.match(readFileSync(`src/screens/${name}.jsx`, 'utf8'), /useSectionWidth\(/);
  const inventory = readFileSync('src/screens/Inventory.jsx', 'utf8');
  for (const name of ['PRIME_SETS_WIDE_MIN_LIST_WIDTH', 'PRIME_SETS_NARROW_MIN_LIST_WIDTH', 'AYATAN_WIDE_MIN_LIST_WIDTH']) assert.match(inventory, new RegExp(`const ${name} =`));
});


test('window resize can trigger a fresh measurement and is removed on cleanup', () => {
  const oldWindow = globalThis.window;
  let callback, removed = false;
  globalThis.window = { addEventListener: (name, fn) => { assert.equal(name, 'resize'); callback = fn; }, removeEventListener: (name, fn) => { removed = name === 'resize' && fn === callback; } };
  try {
    const section = { clientWidth: 300 }, widths = [];
    class Observer { observe() {} disconnect() {} }
    const stop = observeSectionWidth(section, width => widths.push(width), { Observer, windowResize: true });
    section.clientWidth = 400; callback(); stop();
    assert.equal(widths.join(','), '300,400'); assert.equal(removed, true);
  } finally { globalThis.window = oldWindow; }
});

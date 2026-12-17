import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handlePanelEscape, handlePanelPointerDown } from '../../src/lib/panelClosingRule.js';

const target = (matches = []) => ({ closest: (selector) => matches.some((part) => selector.includes(part)) ? {} : null });
test('Escape respects text controls', () => {
  let closed = 0;
  const close = () => closed++;
  handlePanelEscape({ key: 'Escape', target: target(), preventDefault() {} }, close);
  for (const name of ['input', 'textarea']) handlePanelEscape({ key: 'Escape', target: target([name]), preventDefault() {} }, close);
  assert.equal(closed, 1);
});
test('outside press respects panel, cards, text controls and bug report', () => {
  let closed = 0;
  const close = () => closed++;
  for (const matches of [[], ['panel'], ['card'], ['input'], ['data-bug-reporter-modal']]) {
    handlePanelPointerDown({ target: target(matches) }, close, '[card]', '[panel]');
  }
  assert.equal(closed, 1);
});
test('all seven screens use the shared rule', () => {
  for (const name of ['Rivens', 'Mods', 'Relics', 'Cosmetics', 'Foundry', 'Inventory', 'FarmingTargets']) {
    assert.match(readFileSync(new URL(`../../src/screens/${name}.jsx`, import.meta.url), 'utf8'), /usePanelClosingRule/, name);
  }
});

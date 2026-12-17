import test from 'node:test';
import assert from 'node:assert/strict';

import '../../scripts/lib/real-data-harness.mjs';

const { resolveBlueprintOrigin, WARFRAME_ACQUISITIONS } = await import('../../src/lib/acquisitionData.js');

const MARKUP = /Category:|===|<!--|\[\[|\{\{/;

function isClean(text) {
  return typeof text === 'string' && text.length > 0 && !MARKUP.test(text);
}

test('named items with wiki markup no longer leak into the blueprint line', () => {
  const names = [
    'Cycron Solstice Skin',
    'Corinth Solstice Skin',
    'Splat',
    'Squad Health Restore',
    'Ayatan Treasures',
    'Nyx/Prime',
  ];
  const failures = [];
  for (const name of names) {
    const result = resolveBlueprintOrigin(name, {});
    if (result !== null && MARKUP.test(result)) {
      failures.push({ name, result });
    }
  }
  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)));
});

test('no entry of WARFRAME_ACQUISITIONS returns markup via resolveBlueprintOrigin', () => {
  const failures = [];
  for (const key of Object.keys(WARFRAME_ACQUISITIONS)) {
    const result = resolveBlueprintOrigin(key, {});
    if (result !== null && MARKUP.test(result)) {
      failures.push({ key, result });
    }
  }
  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)));
});

test('a clean entry still shows its text', () => {
  const keys = Object.keys(WARFRAME_ACQUISITIONS);
  let picked = null;
  for (const key of keys) {
    const entry = WARFRAME_ACQUISITIONS[key];
    if (entry && isClean(entry.blueprint)) {
      picked = { key, blueprint: entry.blueprint };
      break;
    }
  }
  assert.ok(picked, 'expected at least one clean blueprint entry');
  const result = resolveBlueprintOrigin(picked.key, {});
  assert.ok(typeof result === 'string' && result.length > 0, 'expected non-empty string for ' + picked.key);
  assert.ok(result.includes(picked.blueprint.slice(0, 20)), 'expected result to contain the blueprint text');
});

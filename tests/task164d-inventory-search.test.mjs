import test from 'node:test';
import assert from 'node:assert/strict';
import { itemMatchesSearch } from '../src/lib/inventorySearch.js';

test('name, type label and part names are searched', () => {
  assert.equal(itemMatchesSearch({ name: 'Gauss Blueprint' }, ['gauss', 'blueprint']), true);
  assert.equal(itemMatchesSearch({ name: 'Gauss Blueprint' }, ['volt']), false);
  assert.equal(itemMatchesSearch({ name: 'X', components: ['Neuroptics'] }, ['neuroptics']), true);
  assert.equal(itemMatchesSearch({ name: 'Boltor', weapon_type: 'Primary' }, ['primary']), true);
});

test('flavor text on weapons and frames is never searched', () => {
  const item = { name: 'Koumei', category: 'warframes', description: 'Test the luck of the dice-maiden.' };
  assert.equal(itemMatchesSearch(item, ['test']), false);
  assert.equal(itemMatchesSearch({ ...item, category: 'weapons' }, ['dice']), false);
});

test('effect text on mods and arcanes is searched (crit)', () => {
  assert.equal(itemMatchesSearch({ name: 'Point Strike', category: 'mods', description: '+25% Critical Chance' }, ['critical']), true);
  assert.equal(itemMatchesSearch({ name: 'Arcane X', category: 'arcanes', description: 'On crit, gain armor' }, ['crit']), true);
});

test('parent name that is not on the card is not searched', () => {
  assert.equal(itemMatchesSearch({ name: 'X', parent_name: 'Prime Frame' }, ['frame']), false);
});

test('two words must both be found, and missing fields do not throw', () => {
  assert.equal(itemMatchesSearch({ name: 'Boltor Prime' }, ['boltor', 'prime']), true);
  assert.equal(itemMatchesSearch({ name: 'Boltor' }, ['boltor', 'prime']), false);
  assert.equal(itemMatchesSearch({}, ['a']), false);
});

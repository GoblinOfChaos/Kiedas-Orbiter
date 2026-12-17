import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const types = ['LotusArchgunRandomModRare', 'LotusModularMeleeRandomModRare', 'LotusModularPistolRandomModRare', 'LotusPistolRandomModRare', 'LotusRifleRandomModRare', 'LotusShotgunRandomModRare', 'PlayerMeleeWeaponRandomModRare'];

function problems(merged, official, dict, names, minimum = 22) {
  const missing = [], translations = [], labels = [];
  for (const name of names) {
    const matches = Object.entries(merged).filter(([key]) => key.endsWith('/' + name));
    const deMatches = official.filter(item => item.uniqueName?.endsWith('/' + name));
    if (matches.length !== 1 || deMatches.length !== 1) {
      missing.push(`${name}: expected one record in each file, found ${matches.length} and ${deMatches.length}`);
      continue;
    }
    const entries = matches[0][1].upgradeEntries ?? [];
    const deEntries = deMatches[0].upgradeEntries ?? [];
    const tags = new Set(entries.map(entry => entry.tag));
    for (const entry of deEntries) if (!tags.has(entry.tag)) missing.push(`${name}: ${entry.tag}`);
    const count = entries.filter(entry => Object.hasOwn(dict, entry.prefixTag) && Object.hasOwn(entry, 'canBeBuff')).length;
    if (count < minimum) translations.push(`${name}: ${count} entries, expected at least ${minimum}`);
    for (const entry of entries) {
      const key = entry.upgradeValues?.[0]?.locTag;
      if (typeof key === 'string' && key.startsWith('/Lotus/Language/') && !Object.hasOwn(dict, key)) labels.push(`${name}: ${key}`);
    }
  }
  return { missing, translations, labels };
}

function check(list) {
  assert.equal(list.length, 0, `${list.length} problems; first 5: ${JSON.stringify(list.slice(0, 5))}`);
}

test('checks identify missing tags, preserved names and missing labels', () => {
  const merged = {'/x/Test': {upgradeEntries: [{tag: 'a', prefixTag: '/prefix', canBeBuff: true, upgradeValues: [{locTag: '/Lotus/Language/label'}]}]}};
  const official = [{uniqueName: '/x/Test', upgradeEntries: [{tag: 'a'}, {tag: 'b'}]}];
  const found = problems(merged, official, {'/prefix': 'name'}, ['Test'], 1);
  assert.equal(found.missing.length, 1);
  assert.equal(found.translations.length, 0);
  assert.equal(found.labels.length, 1);
  const complete = problems(merged, official.slice().map(item => ({...item, upgradeEntries: [{tag: 'a'}]})), {'/prefix': 'name', '/Lotus/Language/label': 'label'}, ['Test'], 1);
  check(complete.missing); check(complete.translations); check(complete.labels);
});

const data = process.env.PREVIEW_DATA_DIR ?? 'src-tauri/data';
const read = file => JSON.parse(readFileSync(join(data, 'export', file), 'utf8'));
const merged = read('ExportUpgrades.json');
const official = read('de/ExportUpgrades_en.json').ExportUpgrades;
const dict = read('dict.json');
const real = problems(merged, official, dict, types);
test('all official Riven stat tags are present', () => check(real.missing));
test('Riven name keys and flags are preserved', () => check(real.translations));
test('Riven stat label keys exist in the dictionary', () => check(real.labels));

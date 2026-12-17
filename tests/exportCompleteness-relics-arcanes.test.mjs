import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function problems(official, relics, arcanes) {
  const issues = [];
  for (const item of official) {
    const arcane = item.uniqueName.includes('/CosmeticEnhancers/');
    const actual = (arcane ? arcanes : relics)[item.uniqueName];
    if (!actual) { issues.push(`${item.uniqueName}: missing`); continue; }
    const field = arcane ? 'levelStats' : 'relicRewards';
    if (Array.isArray(item[field]) && (!Array.isArray(actual[field]) || actual[field].length < item[field].length)) {
      issues.push(`${item.uniqueName}: ${field} shorter or missing`);
    }
  }
  return issues;
}

test('finds missing items and shorter lists', () => {
  const sample = [{ uniqueName: '/relic', relicRewards: [1, 2] }, { uniqueName: '/CosmeticEnhancers/a', levelStats: [1] }];
  const found = problems(sample, { '/relic': { relicRewards: [1] } }, {});
  assert.equal(found.length, 2);
  assert.match(found[0], /shorter/);
  assert.match(found[1], /missing/);
  assert.equal(problems(sample, { '/relic': { relicRewards: [1, 2] } }, { '/CosmeticEnhancers/a': { levelStats: [1] } }).length, 0);
});

test('saved exports include official items and full lists', () => {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const dataRoot = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data';
  const official = read(join(dataRoot, 'export', 'de', 'ExportRelicArcane_en.json')).ExportRelicArcane;
  const dir = join(dataRoot, 'export');
  const found = problems(official, read(join(dir, 'ExportRelics.json')), read(join(dir, 'ExportArcanes.json')));
  assert.equal(found.length, 0, `first 5: ${JSON.stringify(found.slice(0, 5))}`);
});

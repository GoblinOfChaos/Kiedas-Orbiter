import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveArcaneDesc } from '../src/lib/inventoryParser.js';

test('older rank entries still use the dictionary', () => {
  const ranks = [[{ tag: 'effect', sub: { amount: 'amount' } }]];
  assert.equal(resolveArcaneDesc(ranks, { effect: '<b>Gain</b> |amount|', amount: 'armor' }), 'Gain armor');
});

test('official rank entries use the highest rank and clean its text', () => {
  const ranks = [{ stats: ['lower rank'] }, { stats: ['<b>On hit:</b>\r\nGain armor', 'Last\nline'] }];
  assert.equal(resolveArcaneDesc(ranks, {}), 'On hit: Gain armor; Last line');
});

test('real arcane entries mostly have descriptions', async () => {
  const file = join(process.env.PREVIEW_DATA_DIR, 'export', 'ExportArcanes.json');
  const entries = Object.entries(JSON.parse(await readFile(file, 'utf8'))).filter(([, entry]) => entry.levelStats?.length);
  assert.ok(entries.length > 0, 'the real file must contain arcane ranks');
  const empty = entries.filter(([, entry]) => !resolveArcaneDesc(entry.levelStats, {})).map(([name]) => name);
  assert.ok(empty.length <= 5, `${empty.length} empty descriptions; first 5: ${JSON.stringify(empty.slice(0, 5))}`);
});

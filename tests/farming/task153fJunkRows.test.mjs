import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../../scripts/lib/real-data-harness.mjs';

const junkFilePath = path.join(process.cwd(), 'src-tauri/data/assets/data/acquisition-junk-rows.json');

test('acquisition-junk-rows.json has 211 distinct non-empty strings and decidedBy user', () => {
  const data = JSON.parse(fs.readFileSync(junkFilePath, 'utf8'));
  assert.equal(data.decidedBy, 'user');
  assert.ok(Array.isArray(data.texts), 'texts should be an array');
  assert.equal(data.texts.length, 211);

  const bad = [];
  const seen = new Set();
  for (const text of data.texts) {
    if (typeof text !== 'string' || !text.trim()) {
      bad.push({ reason: 'empty-or-non-string', text });
      continue;
    }
    const trimmed = text.trim();
    if (seen.has(trimmed)) {
      bad.push({ reason: 'duplicate', text: trimmed });
      continue;
    }
    seen.add(trimmed);
  }
  assert.equal(bad.length, 0, 'first 5: ' + JSON.stringify(bad.slice(0, 5)));
  assert.equal(seen.size, 211);
});

test('isJunkAcquisitionRowText matches junk texts and rejects real routes', async () => {
  const { isJunkAcquisitionRowText } = await import('../../src/lib/acquisitionInfo.js');
  assert.equal(typeof isJunkAcquisitionRowText, 'function');
  assert.equal(isJunkAcquisitionRowText('Complexion (skin tone) swatch.'), true);
  assert.equal(isJunkAcquisitionRowText('Click a sigil below to go to their respective pages on the wiki.'), true);
  assert.equal(isJunkAcquisitionRowText('All parts, except for the blueprint, are tradeable.'), true);

  assert.equal(isJunkAcquisitionRowText("Sold by Baro Ki'Teer for 100 Ducats."), false);
  assert.equal(isJunkAcquisitionRowText('Drop from: Lephantis'), false);
});

test('normalizeAcquisitionRoutes removes a junk text while keeping a real route', async () => {
  const { normalizeAcquisitionRoutes } = await import('../../src/lib/acquisitionInfo.js');
  const junkText = 'Click a sigil below to go to their respective pages on the wiki.';
  const realText = "Sold by Baro Ki'Teer for 100 Ducats.";
  const result = normalizeAcquisitionRoutes(
    [
      { type: 'wiki', source: 'Warframe Wiki', text: junkText, placeLabel: 'Warframe Wiki' },
      { type: 'override', source: 'manual override', text: realText, placeLabel: "Baro Ki'Teer" },
    ],
    { itemName: 'Test Item' },
  );
  const texts = result.map((row) => row.text);
  assert.ok(!texts.includes(junkText), 'junk text should be removed');
  assert.ok(texts.includes(realText), 'real route should stay');
});

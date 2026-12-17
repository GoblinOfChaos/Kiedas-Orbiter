import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs';

const harness = await loadRealHarness({ locale: 'en' });
const exportData = harness.exportsBundle;
const infoModule = await import('../src/lib/acquisitionInfo.js');
const { buildDropIndex } = await import('../src/lib/dropsParser.js');
const { discoverSubjects } = await import('../scripts/item-completeness.mjs');
const indexes = infoModule.buildAllAcquisitionIndexes(exportData);
const dropIndex = buildDropIndex(exportData);
const subjects = discoverSubjects(harness);

function rowsFor(uniqueName, name) {
  const i = indexes;
  return infoModule.getAcquisitionInfo(
    uniqueName,
    name,
    dropIndex,
    exportData.AcquisitionOverrides,
    i.recipeResultIndex,
    i.marketIndex,
    i.bundleIndex,
    i.syndicateIndex,
    i.wikiSigilIndex,
    i.wikiVendorIndex,
    i.wikiTennoGenIndex,
    i.wikiBaroIndex,
    i.exportVendorIndex,
    i.alwaysAvailableIndex,
    i.glyphSupplementIndex,
    i.wikiBlueprintIndex,
    i.wikiResearchIndex,
    i.relicStateIndex,
    i.wikiResourceIndex,
    i.wikiPageAcquisitionIndex,
    i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex,
    i.exportComponentIndex,
  )?.sources || [];
}

function realItemRows(name) {
  const found = subjects.find((item) => item.name.toLowerCase() === name.toLowerCase());
  assert.ok(found, `Missing real item subject: ${name}`);
  return rowsFor(found.uniqueName, found.name);
}

test('splitDropLeadIn: no item has a garbled Dropped by Sold by / Purchased / or line', () => {
  const garbled = [];
  for (const subject of subjects) {
    const rows = rowsFor(subject.uniqueName, subject.name);
    for (const row of rows) {
      const text = String(row?.text || '');
      if (/^Dropped by (?:Sold by|Purchased|or )\b/i.test(text)) {
        garbled.push({ name: subject.name, text });
      }
    }
  }
  assert.equal(garbled.length, 0, `first 5: ${JSON.stringify(garbled.slice(0, 5))}`);
});

test('splitDropLeadIn: Maim keeps Baro sale as a normal sentence and keeps real drops unchanged', () => {
  const rows = realItemRows('Maim');
  const texts = rows.map((row) => String(row.text || ''));
  assert.ok(
    texts.some((t) => t === "Sold by Baro Ki'Teer for 375 Ducats and 150,000 Credits."),
    `Expected Baro sale line for Maim, got: ${JSON.stringify(texts)}`,
  );
  const baroRow = rows.find((row) => row.text === "Sold by Baro Ki'Teer for 375 Ducats and 150,000 Credits.");
  assert.equal(baroRow?.chance, undefined, 'Baro sale row must not have a drop chance');

  const hydro = rows.find((row) => row.text === 'Dropped by Eidolon Hydrolyst.');
  assert.ok(hydro, 'Maim must keep Dropped by Eidolon Hydrolyst.');
  assert.equal(hydro.chance, 0.0833);

  const longShadow = rows.find((row) => row.text === 'Dropped by Long Shadow Missions.');
  assert.ok(longShadow, 'Maim must keep Dropped by Long Shadow Missions.');
  assert.equal(longShadow.chance, 0.0025);
});

test("splitDropLeadIn: Butcher's Revelry keeps vendor sales without Dropped by and keeps Ghoul Rictus drop", () => {
  const rows = realItemRows("Butcher's Revelry");
  const texts = rows.map((row) => String(row.text || ''));

  const opSupply = rows.find((row) => row.text === 'Purchased from Operational Supply (Rank 3+) for 3000x Standing, 3500x Credits.');
  assert.ok(opSupply, `Expected Operational Supply line, got: ${JSON.stringify(texts)}`);
  assert.equal(opSupply.chance, undefined);

  const hok = rows.find((row) => row.text === 'Hok (Rank 3+) for 20,000 Standing.');
  assert.ok(hok, `Expected Hok vendor line without "Dropped by or ", got: ${JSON.stringify(texts)}`);
  assert.equal(hok.chance, undefined);

  const ghoul = rows.find((row) => row.text === 'Dropped by Ghoul Rictus.');
  assert.ok(ghoul, 'Butcher\'s Revelry must keep Dropped by Ghoul Rictus.');
  assert.equal(ghoul.chance, 0.0101);
});

test('splitDropLeadIn: Full Contact, Sweeping Serration, Tempo Royale, and Volcanic Edge keep Baro sale and real drops', () => {
  const fullContact = realItemRows('Full Contact');
  assert.ok(fullContact.some((r) => r.text === "Sold by Baro Ki'Teer for 365 Ducats and 220,000 Credits." && r.chance === undefined));
  assert.ok(fullContact.some((r) => r.text === 'Dropped by Eidolon Teralyst.' && r.chance === 0.0833));

  const sweeping = realItemRows('Sweeping Serration');
  assert.ok(sweeping.some((r) => r.text === "Sold by Baro Ki'Teer for 375 Ducats and 150,000 Credits." && r.chance === undefined));
  assert.ok(sweeping.some((r) => r.text === 'Dropped by Eidolon Hydrolyst.' && r.chance === 0.0833));

  const tempo = realItemRows('Tempo Royale');
  assert.ok(tempo.some((r) => r.text === "Sold by Baro Ki'Teer for 385 Ducats and 175,000 Credits." && r.chance === undefined));
  assert.ok(tempo.some((r) => r.text === 'Dropped by Isolator Bursa.'));

  const volcanic = realItemRows('Volcanic Edge');
  assert.ok(volcanic.some((r) => r.text === "Sold by Baro Ki'Teer for 300 Ducats and 150,000 Credits." && r.chance === undefined));
  assert.ok(volcanic.some((r) => r.text === 'Dropped by Thermic Raknoid.' && r.chance === 0.005));
});

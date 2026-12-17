import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseDropTablesHtml,
  validateDropTables,
  realDropRows,
  DropTablesFormatError,
  KNOWN_SECTIONS,
  sectionKind,
} from '../../src/lib/deDropTables/parse.js';

const html = readFileSync(new URL('../../src/lib/deDropTables/fixtures/mini.html', import.meta.url), 'utf8');

test('parses place rotations and fractions', () => {
  const { sections } = parseDropTablesHtml(html);
  const rows = sections.missionRewards;
  assert.ok(rows.some((r) => r.place === 'Mercury/Apollodorus (Survival)' && r.rotation === 'Rotation A' && r.item === '2,000 Credits Cache' && r.chance === 0.5));
  assert.ok(rows.every((r) => r.chance > 0 && r.chance <= 1));
});

test('parses by-source rows with source chance', () => {
  const { sections } = parseDropTablesHtml(html);
  const row = sections.resourceByAvatar.find((x) => x.source === 'Vem Tabook' && x.item === 'Neurodes');
  assert.equal(row.chance, 1);
  assert.equal(row.sourceChance, 0.5);
});

// A new bounty table copied in layout from the official page (Tau Fornax, 2026-12).
const tau = '<h3 id="tauRewards">Tau Fornax Bounty Rewards:</h3><table>'
  + '<tr><th colspan="3">Level  55 - 60 Tau Fornax Docks Bounty</th></tr>'
  + '<tr><th colspan="3">Rotation A</th></tr>'
  + '<tr><td class="pad-cell"></td><th colspan="2">Final stage</th></tr>'
  + '<tr><td></td><td>Brysko Systems Blueprint</td><td>Uncommon (13.16%)</td></tr>'
  + '<tr class="blank-row"><td class="blank-row" colspan="3"></td></tr></table>';
const withSection = (extra) => html.replace('<h3 id="relicRewards"', extra + '<h3 id="relicRewards"');

test('sectionKind knows the documented ids and reads new ids by their name', () => {
  assert.equal(sectionKind('missionRewards'), 'place');
  assert.equal(sectionKind('hexRewards'), 'bounty');
  assert.equal(sectionKind('tauRewards'), 'bounty');
  assert.equal(sectionKind('weaponByAvatar'), 'source');
  assert.equal(sectionKind('gearByDrop'), 'item');
  assert.equal(sectionKind('oddThing'), null);
});

test('a new bounty table is read with its level, rotation and stage', () => {
  const parsed = parseDropTablesHtml(withSection(tau));
  assert.deepEqual(parsed.sections.tauRewards, [{ place: 'Level 55 - 60 Tau Fornax Docks Bounty', rotation: 'Rotation A', stage: 'Final stage', item: 'Brysko Systems Blueprint', rarity: 'Uncommon', chance: 0.1316 }]);
  assert.deepEqual(parsed.newSections, ['tauRewards']);
  assert.deepEqual(parsed.unreadSections, []);
});

test('an unknown section is skipped and named, never fatal', () => {
  const parsed = parseDropTablesHtml(withSection('<h3 id="oddThing">Odd:</h3><table><tr><td>x</td></tr></table>'));
  assert.deepEqual(parsed.unreadSections.map((u) => u.section), ['oddThing']);
  assert.ok(parsed.sections.missionRewards.length > 0);
});

test('a new section with a row it cannot read is skipped and named', () => {
  const parsed = parseDropTablesHtml(withSection(tau.replace('Uncommon (13.16%)', 'Uncommon')));
  assert.equal(parsed.sections.tauRewards, undefined);
  assert.equal(parsed.unreadSections[0].section, 'tauRewards');
  assert.match(parsed.unreadSections[0].reason, /rarity/i);
});

test('unrecognised row shape throws, never skipped', () => {
  const bad = html.replace('<tr><td>2,000 Credits Cache</td><td>Common (50.00%)</td></tr>', '<tr><td>2,000 Credits Cache</td><td>Common</td></tr>');
  assert.throws(() => parseDropTablesHtml(bad), DropTablesFormatError);
});

test('rotation groups must sum to 100 within 0.15; exceptions are warnings not errors', () => {
  const parsed = parseDropTablesHtml(html);
  const validation = validateDropTables(parsed);
  assert.equal(validation.ok, true);
});

test('under-review zero-percent placeholder parses and validates as a warning', () => {
  const placeholder = html.replace('Common (50.00%)', 'Beyond Legendary (Under Review) (0.00%)');
  const parsed = parseDropTablesHtml(placeholder);
  const row = parsed.sections.missionRewards.find((entry) => entry.item === '2,000 Credits Cache');
  assert.equal(row.underReview, true);
  const validation = validateDropTables(parsed);
  assert.equal(validation.ok, true);
  assert.match(validation.warnings.join(' '), /1 under-review placeholder rows ignored/);
});

test('zero-percent non-placeholder is a validation error', () => {
  const zeroChance = html.replace('Common (50.00%)', 'Common (0.00%)');
  const validation = validateDropTables(parseDropTablesHtml(zeroChance));
  assert.equal(validation.ok, false);
  assert.match(validation.errors.join(' '), /chance out of range/);
});

test('realDropRows removes only under-review placeholders', () => {
  const rows = [{ item: 'placeholder', underReview: true }, { item: 'real', chance: 0.25 }, { item: 'unflagged', chance: 0 }];
  assert.deepEqual(realDropRows(rows), [rows[1], rows[2]]);
});

test('sharp row-count drop versus previous snapshot is an error', () => {
  const parsed = parseDropTablesHtml(html);
  const previous = { stats: { rows: parsed.stats.rows * 10, places: parsed.stats.places * 10 } };
  const validation = validateDropTables(parsed, previous);
  assert.equal(validation.ok, false);
  assert.match(validation.errors.join(' '), /row count/i);
});

test('KNOWN_SECTIONS lists exactly the 20 documented ids', () => assert.equal(KNOWN_SECTIONS.length, 20));

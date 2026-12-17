import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs';

const { parseInventory } = await import('../src/lib/inventoryParser.js');
const { cosmeticType, isCosmeticCustomsEntry } = await import('../src/lib/cosmeticType.js');
const test = nodeTest;
const harness = await loadRealHarness({ locale: 'en' });
const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null);
const currentArcanes = [
  'Arcane Barricade', 'Arcane Persistence', 'Secondary Targe', 'Arcane Expertise',
  'Arcane Circumvent', 'Arcane Rapport', 'Secondary Dauntless', 'Primary Bulwark',
  'Primary Darkshot', 'Arcane Excision', 'Melee Assimilation', 'Primary Overcharge',
  'Arcane Glacier', 'Arcane Thermodynamic', 'Secondary Irradiate', 'Melee Scourge',
  'Shotgun Chipflip', 'Primary Debilitate', 'Magus Phase', 'Arcane Concentration',
  'Arcane Sculptor', 'Primary Compression', 'Arcane Transposition', 'Arcane Investment',
  'Melee Careen',
];
const retiredArcanes = ['Arcane Protection', 'Arcane Liquid', 'Arcane Shield',
  'Arcane Detoxifier', 'Arcane Defense', 'Arcane Temperance', 'Arcane Survival'];

test('unowned Prisma companions appear without increasing the Robotics mastery count', () => {
  const shade = parsed.sentinels.find(item => item.name === 'Prisma Shade');
  const laser = parsed.companion_weapons.find(item => /^Prisma Burst Laser(?: Pistol)?$/.test(item.name));
  assert.ok(shade, 'Prisma Shade must appear');
  assert.ok(laser, 'Prisma Burst Laser must appear');
  for (const item of [shade, laser]) {
    assert.equal(item.owned, false, item.name);
    assert.equal(item.masterable, false, item.name);
  }
  const robotics = [...parsed.sentinels, ...parsed.moas, ...parsed.hounds, ...parsed.companion_weapons];
  const count = items => items.filter(item => item.masterable !== false).length;
  assert.equal(count(robotics), count(robotics.filter(item => item !== shade && item !== laser)));
});

test('current unowned arcanes appear and retired unowned arcanes stay out', () => {
  const names = new Set(parsed.arcanes_catalog.map(item => item.name));
  for (const name of currentArcanes) assert.ok(names.has(name), name + ' must appear');
  for (const name of retiredArcanes) assert.equal(names.has(name), false, name + ' must stay out');
});

test('Laika Hound Skin is a Companion cosmetic and non-skin MoaPets records stay out', () => {
  const skin = '/Lotus/Types/Game/MoaPets/BryskoHoundSkin';
  assert.equal(isCosmeticCustomsEntry(skin), true);
  assert.equal(cosmeticType(skin, null, 'Skin'), 'Companion');
  assert.equal(isCosmeticCustomsEntry('/Lotus/Types/Game/MoaPets/BryskoHound'), false);
});

test('every real MoaPets skin is admitted as a Companion cosmetic', () => {
  const entries = Object.entries(harness.exportsBundle.ExportCustoms);
  const skins = entries.filter(([key, entry]) => /^\/Lotus\/Types\/Game\/MoaPets\/.+Skin$/.test(entry.uniqueName || key));
  assert.ok(skins.some(([key, entry]) => (entry.uniqueName || key).endsWith('/BryskoHoundSkin')), 'real Laika record required');
  for (const [key, entry] of skins) {
    const uniqueName = entry.uniqueName || key;
    assert.equal(isCosmeticCustomsEntry(uniqueName), true, uniqueName);
    assert.equal(cosmeticType(uniqueName, entry.icon, 'Skin'), 'Companion', uniqueName);
    console.log('MoaPets skin:', uniqueName, entry.description);
  }
});

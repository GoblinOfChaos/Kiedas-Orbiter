import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const exceptions = JSON.parse(
  readFileSync(join(process.cwd(), 'src-tauri/data/assets/data/placeholder-exceptions.json'), 'utf8')
);
const routes = JSON.parse(
  readFileSync(join(process.cwd(), 'src-tauri/data/assets/data/verified-routes.json'), 'utf8')
);

const removed = [
  '/Lotus/Upgrades/Skins/Armor/EvilBaroArmour/EvilBaroArmourA',
  '/Lotus/Upgrades/Skins/Clan/EvilBaroHaloBadgeItem',
  '/Lotus/Upgrades/Skins/Effects/BaroEvilEphemeraB',
  '/Lotus/Upgrades/Skins/Necramech/MechWeapon/EvilBaroMausolonSkin',
  '/Lotus/Upgrades/Skins/Parazon/EvilBaroParazonSkin'
];
const kept = '/Lotus/Upgrades/Skins/Necramech/EvilBaroNecramechHelmet';

const vendorItems = [
  ['/Lotus/Upgrades/Skins/Armor/EvilBaroArmour/EvilBaroArmourA', ['303,303', '303']],
  ['/Lotus/Upgrades/Skins/Effects/BaroEvilEphemeraB', ['98,002', '88']],
  ['/Lotus/Upgrades/Skins/Necramech/MechWeapon/EvilBaroMausolonSkin', ['341,876', '134']],
  ['/Lotus/Upgrades/Skins/Parazon/EvilBaroParazonSkin', ['220,022', '163']],
  ['/Lotus/Upgrades/Skins/Clan/EvilBaroHaloBadgeItem', ['336,801', '172']]
];
const rewardItems = [
  '/Lotus/Upgrades/Skins/Duelist/DuelistHelmet',
  '/Lotus/Upgrades/Skins/Duelist/DuelistSkin',
  '/Lotus/Upgrades/Skins/Geode/CitrinePrimeSkin',
  '/Lotus/Upgrades/Skins/Runner/GaussPrimeHelmet',
  '/Lotus/Types/Game/InfestedKavatPet/Patterns/InfestedCritterPatternDefault',
  '/Lotus/Types/Game/InfestedPredatorPet/Patterns/InfestedPredatorPatternDefault',
  '/Lotus/Types/Game/KubrowPet/Patterns/KubrowPetPatternInfested'
];

test('placeholder-exceptions: five Eskhatos items removed, Necramech helmet kept, length 37', () => {
  const names = exceptions.items.map((i) => i.uniqueName);
  const failures = [];
  for (const u of removed) {
    if (names.includes(u)) failures.push('still hidden: ' + u);
  }
  if (!names.includes(kept)) failures.push('wrongly removed: ' + kept);
  if (exceptions.items.length !== 37) {
    failures.push('items length is ' + exceptions.items.length + ', expected 37');
  }
  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)));
});

test('placeholder-exceptions: three new hidden items with owner reasons', () => {
  const newItems = [
    '/Lotus/Upgrades/Skins/Geode/CitrinePrimeHelmet',
    '/Lotus/Weapons/CrewShip/Countermeasures/DecoyCountermeasure',
    '/Lotus/Weapons/CrewShip/Countermeasures/SmokeCountermeasure'
  ];
  const failures = [];
  const byName = new Map(exceptions.items.map((i) => [i.uniqueName, i]));
  for (const u of newItems) {
    const entry = byName.get(u);
    if (!entry) { failures.push('missing from hide list: ' + u); continue; }
    if (entry.decidedBy !== 'user') failures.push('decidedBy not user: ' + u);
    if (!entry.reason) failures.push('empty reason: ' + u);
  }
  const eschatos = byName.get('/Lotus/Upgrades/Skins/Necramech/EvilBaroNecramechHelmet');
  if (!eschatos) failures.push('missing: /Lotus/Upgrades/Skins/Necramech/EvilBaroNecramechHelmet');
  else if (!eschatos.reason.includes('Eskhatos Necramech Skin')) {
    failures.push('Eschatos reason missing "Eskhatos Necramech Skin": ' + eschatos.reason);
  }
  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)));
});

test('verified-routes: twelve new entries with correct kind, text and quote', () => {
  const failures = [];
  for (const [u, prices] of vendorItems) {
    const entry = routes[u];
    if (!entry) { failures.push('missing route: ' + u); continue; }
    const rs = entry.routes || [];
    if (rs.length !== 1) { failures.push('route count ' + rs.length + ': ' + u); continue; }
    const r = rs[0];
    if (r.kind !== 'vendor') failures.push('kind not vendor: ' + u);
    if (!r.text) failures.push('empty text: ' + u);
    else if (!prices.every((p) => r.text.includes(p))) failures.push('missing price in text: ' + u);
    if (!r.source || !r.source.quote) failures.push('empty quote: ' + u);
  }
  for (const u of rewardItems) {
    const entry = routes[u];
    if (!entry) { failures.push('missing route: ' + u); continue; }
    const rs = entry.routes || [];
    if (rs.length !== 1) { failures.push('route count ' + rs.length + ': ' + u); continue; }
    const r = rs[0];
    if (r.kind !== 'reward') failures.push('kind not reward: ' + u);
    if (!r.text) failures.push('empty text: ' + u);
    if (!r.source || !r.source.quote) failures.push('empty quote: ' + u);
  }
  if (routes['/Lotus/Upgrades/Skins/Geode/CitrinePrimeHelmet']) {
    failures.push('Citrine Prime Helmet must not have a route');
  }
  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)));
});

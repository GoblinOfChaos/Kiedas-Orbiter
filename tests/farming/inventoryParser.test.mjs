import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { makeHarness } from '../../scripts/lib/real-data-harness.mjs';

const { getWeaponBucket, parseInventory } = await import('../../src/lib/inventoryParser.js');

const weaponFixtures = [
  { uniqueName: '/Lotus/Weapons/Tenno/LongGuns/TestRifle', productCategory: 'LongGuns', masteryReq: 8 },
  { uniqueName: '/Lotus/Weapons/Tenno/Pistol/TestPistol', productCategory: 'Pistols', masteryReq: 0, noise: true },
  { uniqueName: '/Lotus/Weapons/Tenno/Melee/TestBlade', productCategory: 'Melee', masteryReq: 5 },
  { uniqueName: '/Lotus/Types/Friendly/Pets/MoaPets/MoaPetParts/TestPayload', productCategory: 'Pistols', masteryReq: 0, damagePerShot: [1] },
  { uniqueName: '/Lotus/Powersuits/Fairy/FlightSword', productCategory: 'SpecialItems', slot: 5, masteryReq: 0, damagePerShot: [1] },
  { uniqueName: '/Lotus/Weapons/Tenno/Bayonet/TnBayonetMeleeWeapon', productCategory: 'Melee', masteryReq: 14 },
];

test('DE weapon bucket uses productCategory/slot without admitting internal weapon definitions', () => {
  assert.deepEqual(weaponFixtures.map((entry) => getWeaponBucket(entry, entry.uniqueName)), ['primary', 'secondary', 'melee', null, null, null]);
  assert.equal(getWeaponBucket({ productCategory: 'Melee', damagePerShot: [1], masteryReq: 4 }, '/Lotus/Weapons/Tenno/Melee/TestBlade'), 'melee');
  // Doppelganger Grimoire: Pistols but slot 5 -> not a player weapon; the real Grimoire (slot 0) stays.
  assert.equal(getWeaponBucket({ productCategory: 'Pistols', slot: 5, masteryReq: 10, noise: 'ALARMING' }, '/Lotus/Weapons/Tenno/Grimoire/TnDoppelgangerGrimoire'), null);
  assert.equal(getWeaponBucket({ productCategory: 'Pistols', slot: 0, masteryReq: 10 }, '/Lotus/Weapons/Tenno/Grimoire/TnGrimoire'), 'secondary');
  // Vinquibus: a real masterable rifle that lives under /Bayonet/; attachment definitions (masteryReq 0) stay excluded.
  assert.equal(getWeaponBucket({ productCategory: 'LongGuns', masteryReq: 14, codexSecret: false, noise: 'ALARMING' }, '/Lotus/Weapons/Tenno/Bayonet/TnBayonetRifleWeapon'), 'primary');
  assert.equal(getWeaponBucket({ productCategory: 'LongGuns', masteryReq: 0, noise: 'ALARMING' }, '/Lotus/Weapons/Tenno/Bayonet/TnBayonetAttachment'), null);
  assert.equal(getWeaponBucket({ slot: 0, masteryReq: 4 }, '/Lotus/Weapons/Tenno/Pistol/TestPistol'), 'secondary');
});

test('inventoryParser craftable projection carries outputQty from ExportRecipes.num', async () => {
  const parserPath = fileURLToPath(new URL('../../src/lib/inventoryParser.js', import.meta.url));
  const source = await readFile(parserPath, 'utf8');
  const craftableStart = source.indexOf('craftable: (() => {');
  const craftableEnd = source.indexOf('    })(),', craftableStart);

  assert.ok(craftableStart >= 0, 'craftable builder must exist');
  assert.ok(craftableEnd > craftableStart, 'craftable builder must have an end');
  const craftableSource = source.slice(craftableStart, craftableEnd);
  assert.match(craftableSource, /outputQty:\s+recipe\.num\s+===\s+undefined\s+\?\s+1\s+:\s+recipe\.num/);
});

test('prime component ownership uses the export recipe identity alias', () => {
  const harness = makeHarness({
    dict: {
      '/Lotus/Language/CitrinePrime': 'Citrine Prime',
      '/Lotus/Language/CitrinePrimeHelmet': 'Citrine Prime Neuroptics',
    },
    ExportImages: {}, ExportWarframes: { '/Lotus/Powersuits/Geode/CitrinePrime': { name: '/Lotus/Language/CitrinePrime' } },
    ExportRecipes: {
      '/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeBlueprint': { resultType: '/Lotus/Powersuits/Geode/CitrinePrime', ingredients: [{ ItemType: '/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeHelmetComponent', ItemCount: 1 }] },
      '/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeHelmetComponentRecipe': { uniqueName: '/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeHelmetBlueprint', resultType: '/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeHelmetComponent', ingredients: [] },
    },
    WI_Warframes: {}, WI_Resources: {}, AcquisitionItems: [],
  })
  const parsed = parseInventory({ Recipes: [{ ItemType: '/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeHelmetBlueprint', ItemCount: 1 }] }, harness.exportsBundle, harness.dict, 'en', null)
  const part = parsed.primeSets['Citrine Prime']?.parts.find((entry) => entry.unique_name.endsWith('CitrinePrimeHelmetComponent'))
  assert.equal(part?.owned, true)
})

test('recipes the equipment catalog excludes are placed in Foundry catalogs by foundryGroup; hidden ones leave the Foundry', () => {
  const harness = makeHarness({
    dict: {
      '/Lotus/Language/HelminthAbility': 'Helminth Ability',
      '/Lotus/Language/SomeQuestKey': 'Quest Key',
      '/Lotus/Language/TestSkin': 'Test Skin',
      '/Lotus/Language/TestBait': 'Test Bait',
    },
    ExportImages: {},
    ExportWarframes: {},
    ExportWeapons: {},
    ExportResources: [
      { uniqueName: '/Lotus/Types/Restoratives/TestBait', name: '/Lotus/Language/TestBait', parentName: '/Lotus/Types/Restoratives/FishBait/' },
    ],
    ExportCustoms: [
      { uniqueName: '/Lotus/Upgrades/Skins/TestSkin', name: '/Lotus/Language/TestSkin', productCategory: 'WeaponSkins' },
    ],
    ExportRecipes: {
      '/Lotus/Types/Recipes/AbilityOverrides/HelminthAbilityBlueprint': {
        resultType: '/Lotus/Powersuits/Abilities/HelminthAbility',
        hidden: true,
        ingredients: [],
      },
      '/Lotus/Types/Recipes/Quests/SomeQuestKeyBlueprint': {
        resultType: '/Lotus/Language/SomeQuestKey',
        ingredients: [],
      },
      '/Lotus/Types/Recipes/WarframeRecipes/GhostChassisBlueprint': {
        resultType: '/Lotus/Powersuits/Ghost/GhostChassis',
        ingredients: [],
      },
      '/Lotus/Types/Recipes/Skins/TestSkinBlueprint': {
        resultType: '/Lotus/Upgrades/Skins/TestSkin',
        ingredients: [],
      },
      '/Lotus/Types/Recipes/Restoratives/TestBaitBlueprint': {
        resultType: '/Lotus/Types/Restoratives/TestBait',
        ingredients: [],
      },
    },
    WI_Warframes: {},
    WI_Resources: {},
    AcquisitionItems: [],
  });
  const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null);

  // Placement catalogs the Foundry tabs read; every item carries foundryGroup.
  const catalogs = {
    misc: parsed.foundry_misc_catalog, appearance: parsed.foundry_appearance_catalog, gear: parsed.foundry_gear_catalog,
    landing: parsed.foundry_landing_craft_catalog, primary: parsed.foundry_primary_catalog,
  };
  const find = (resultType) => Object.entries(catalogs).flatMap(([tab, list]) => (list || []).filter((item) => item.unique_name === resultType).map((item) => ({ tab, item })));
  // A hidden Helminth recipe is not built in the Foundry: it appears on no tab and is not a Foundry recipe.
  assert.equal(find('/Lotus/Powersuits/Abilities/HelminthAbility').length, 0);
  const craftableBpKeys = new Set(parsed.craftable.map((entry) => entry.uniqueName));
  assert.ok(!craftableBpKeys.has('/Lotus/Types/Recipes/AbilityOverrides/HelminthAbilityBlueprint'));
  const expected = [
    ['/Lotus/Language/SomeQuestKey', 'misc', 'quest', '/Lotus/Types/Recipes/Quests/SomeQuestKeyBlueprint'],
    ['/Lotus/Powersuits/Ghost/GhostChassis', 'misc', 'component_blueprints', '/Lotus/Types/Recipes/WarframeRecipes/GhostChassisBlueprint'],
    ['/Lotus/Upgrades/Skins/TestSkin', 'appearance', 'skins', '/Lotus/Types/Recipes/Skins/TestSkinBlueprint'],
    ['/Lotus/Types/Restoratives/TestBait', 'gear', 'consumables', '/Lotus/Types/Recipes/Restoratives/TestBaitBlueprint'],
  ];
  for (const [resultType, tab, group, bpKey] of expected) {
    const hits = find(resultType);
    assert.equal(hits.length, 1, ` must be on exactly one Foundry tab`);
    assert.equal(hits[0].tab, tab);
    assert.equal(hits[0].item.foundryGroup, group);
    assert.ok(craftableBpKeys.has(bpKey), ` must be a normal Foundry recipe so its card opens the recipe panel`);
  }
});

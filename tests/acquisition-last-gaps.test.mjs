// TASK-59-LASTGAPS: four last acquisition gaps found in a wiki check.
// Reads the real game exports and the real acquisition_overrides.json and
// calls getAcquisitionInfo exactly the way the Inventory screen does
// (uniqueName + display name + drop index + overrides + the built indexes).
//
// Backing for each change (game export first, wiki second):
// 1. Trojan Tracker (/Lotus/Upgrades/Mods/Immortal/AntivirusThreeMod):
//    DE ExportBundles lists both Market packs - "Coda Antivirus Mod Pack"
//    (/Lotus/Types/StoreItems/Packages/1999EchoesAntivirusModBundle,
//    platinumCost 100, one copy of each of the 8 Antivirus mods) and
//    "Complete Protection Antivirus Pack"
//    (/Lotus/Types/StoreItems/Packages/1999EchoesCompleteModBundle,
//    platinumCost 130, all 8 Antivirus mods + the 5 Potency mods).
//    The transmute line is card-requested wording (transmute rules are not
//    in the DE export; noted in AGENT_REPORT.md).
// 2. Vitality (/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod):
//    DE ExportKeys "The Teacher" quest chain (ModQuestKeyChain, dict
//    /Lotus/Language/ModQuest/ModQuestTitle = "The Teacher") stage 3
//    itemsToGiveWhenTriggered includes the Vitality store item. Wiki agrees
//    ("An unranked Vitality is given during The Teacher Quest").
// 3. Gorgon blueprint: the game's own drop table (DropsAll / drops.wf) lists
//    only Heavy Gunner / Arid Heavy Gunner / Frontier Heavy Gunner / Wardens
//    for the Gorgon blueprint. "Gokstad Officers" is wiki-only
//    (wiki.warframe.com Gorgon page lists Gokstad Officers as a dropper);
//    added to the existing "Dropped by ..." sentences in both records.
// 4. Aspirant Zorba: ExportVendors.json's AspirantZorbaVendorManifest carries
//    NO location field (only isDynamic / isOneBinPerCycle / items), so the
//    game's data does not confirm "Fortuna" OR "any Relay". Left unchanged -
//    asserting the current rows instead (see AGENT_REPORT.md).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const { exportsBundle: exportData, dict } = await loadRealHarness({ locale: 'en' })
const infoModule = await import('../src/lib/acquisitionInfo.js')
const indexes = infoModule.buildAllAcquisitionIndexes(exportData)
const dropsModule = await import('../src/lib/dropsParser.js')
const convertModule = await import('../src/lib/deDropTables/convert.js')
const withDeDrops = convertModule.DE_DROP_TABLES_ENABLED && exportData?.DEDropTables
  ? { ...exportData, DropsAll: convertModule.convertDeDropTables(exportData.DEDropTables, exportData.DropsAll) }
  : exportData
const dropIndex = dropsModule.buildDropIndex(withDeDrops)
const { parseInventory } = await import('../src/lib/inventoryParser.js')

const OVERRIDES_PATH = 'src-tauri/data/assets/data/acquisition_overrides.json'
const overridesData = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8'))

// The screen's arguments (see tests/acquisition-parts-screen.test.mjs and
// tests/acquisition-gap-routes.test.mjs): lookupKey from the parsed
// inventory when the player owns the item, else the export path; displayName
// = the print name the parser gives the card.
const indexNames = new Map()
try {
  const raw = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/user/inventory.json`, 'utf8'))
  const all = parseInventory(raw, exportData, dict, 'en', null).all || []
  for (const item of all) {
    const key = String(item.unique_name || item.uniqueName || '')
    if (!key) continue
    if (!indexNames.has(key)) indexNames.set(key, new Set())
    indexNames.get(key).add(String(item.name || ''))
  }
} catch (error) {
  console.error('inventory fallback:', error.message)
}

// The four drawer lookups (record key -> display-name candidates).
const ITEMS = {
  trojan: {
    label: 'Trojan Tracker',
    key: '/Lotus/Upgrades/Mods/Immortal/AntivirusThreeMod',
    fallbackNames: ['Trojan Tracker'],
  },
  vitality: {
    label: 'Vitality',
    key: '/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod',
    fallbackNames: ['Vitality'],
  },
  gorgonBlueprint: {
    label: 'Gorgon blueprint',
    key: '/Lotus/Types/Recipes/Weapons/GorgonBlueprint',
    fallbackNames: ['Gorgon Blueprint', 'Gorgon'],
  },
  gorgonBuilt: {
    label: 'Gorgon (built)',
    key: '/Lotus/Weapons/Tenno/Rifle/HeavyRifle',
    fallbackNames: ['Gorgon'],
  },
  enkausBlueprint: {
    label: 'Enkaus Blueprint (Zorba)',
    key: '/Lotus/Types/Recipes/Weapons/EnkausBlueprint',
    fallbackNames: ['Enkaus Blueprint'],
  },
}

for (const item of Object.values(ITEMS)) {
  const owned = [...(indexNames.get(item.key) || [])]
  item.names = [...owned, ...item.fallbackNames].filter((v, i, a) => a.indexOf(v) === i).slice(0, 3)
}
const nameCandidates = (item) => item.names || item.fallbackNames

function rowsFor(key, displayName) {
  const info = infoModule.getAcquisitionInfo(
    key, displayName, dropIndex, overridesData,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex)
  return (info?.sources || []).map((source) => String(source.text || '')).filter(Boolean)
}

// Drawer rows measured BEFORE the data change (printed with the very same
// lookup when the pre-change baseline was recorded - see AGENT_REPORT.md).
// These are used as keep-guards: nothing still true may disappear.
const BEFORE_ROWS = {
  trojan: [
    'Dropped by Höllvania Central Mall Bounty Lvl 125-130.',
  ],
  gorgonBlueprintBefore: [
    'Heavy Gunner Enemies (Grineer Missions - 1%)',
    'Drop from: Frontier Heavy Gunner (100%)',
    'Arid Heavy Gunner (100%)',
    'Narmer Heavy Gunner (100%)',
    'Corrupted Warden (100%)',
    'Grineer Warden (100%).',
    'Blueprint: Dropped by Heavy Gunners, Arid Heavy Gunners, and Grineer Wardens.',
  ],
  gorgonBuiltBefore: [
    'Heavy Gunner Enemies (Grineer Missions - 1%)',
    'As a drop from: Frontier Heavy Gunner (100%)',
    'Arid Heavy Gunner (100%)',
    'Narmer Heavy Gunner (100%)',
    'Corrupted Warden (100%)',
    'Grineer Warden (100%).',
    'Blueprint: Dropped by Heavy Gunners, Arid Heavy Gunners, and Grineer Wardens.',
  ],
  enkaus: [
    'Blueprint: Reward from Follie\'s Hunt.',
    'Listed by Aspirant Zorba (any Relay).',
    'Price listed in the export: 1200x Atramentum.',
  ],
}

// Vitality's pre-change dropper rows (derived one-per-drop from the override's
// own "Drops from: ..." sentence; measured on the original data).
const VITALITY_BEFORE = [
  'Void Treasure Room Storage Container.', 'Janus Captain Vor.', 'Arid Lancer.',
  'Drekar Scorpion.', 'Hellion.', 'Terra Attack Drone (2).', 'Nemes.',
  'Drekar Elite Lancer.', 'Captain Vor.', 'Narmer Commander.', 'Observation Drone.',
  'Carabus.', 'Mutalist Alad V.', 'Special Duty Coildrive.', 'Scrofa Shield Osprey.',
  'Attack Drone.', 'Tyl Regor (2).', 'Coildrive.', 'Lancer.', 'Tusk Reaver.',
  'Terra Turret Osprey (2).', 'Tusk Lancer.', 'Tusk Hellion.', 'Terra Shield Osprey.',
  'Arid Hellion.', 'Vapos Oxium Osprey.', 'Terra Oxium Osprey.', 'Alad V.',
  'Taro Secura Osprey.', 'Frontier Hellion.', 'Orb Vallis - Spaceport Enemies.',
  'Frontier Regulator.', 'Sensor Regulator.', 'Nightwatch Reaver.', 'Narmer Hellion.',
  'Regulator.', 'Rathuum Broadcaster.', 'Narmer Coildrive.', 'Kuva Lancer.',
  'Juno Oxium Osprey.', 'Narmer Observation Drone.', 'Kuva Hellion.', 'Remech Osprey.',
  'Narmer Lancer.', 'Oxium Osprey.', 'Scaldra TI-92.', 'Drekar Lancer.',
  'Heavy Gunner (2).', 'Frontier Lancer.', 'Tier 1 Interception.',
  'Cetus Bounty Lvl 5-15 Stage 4 of 5.', 'Infested Salvage.', 'Tier 3 Interception.',
  'Tier 2 Interception.', 'Dark Sector Defense.', 'Cetus Bounty Lvl 5-15 Stage 2.',
  'Tier 2 Spy.', 'Tier 3 Defense.', 'Capture.', 'Cetus Bounty Lvl 5-15 Stage 1.',
]

function keepProblems(afterTexts, beforeTexts, label) {
  const problems = []
  for (const before of beforeTexts) {
    if (!afterTexts.includes(before)) problems.push(`${label}: lost row "${before}"`)
  }
  return problems
}

test('trojan tracker: market packs and transmute routes appear, bounty row kept', () => {
  const candidates = nameCandidates(ITEMS.trojan)
  const allTexts = candidates.flatMap((name) => rowsFor(ITEMS.trojan.key, name))
  console.log(`[AFTER] Trojan Tracker (${ITEMS.trojan.key}): ` + JSON.stringify(rowsFor(ITEMS.trojan.key, candidates[candidates.length - 1])))
  const EXPECT = [
    /Coda Antivirus Mod Pack/,
    /Complete Protection Antivirus Pack/,
    /100 Platinum/,
    /130 Platinum/,
    /transmuting four Antivirus mods/i,
  ]
  for (const name of candidates) {
    const texts = rowsFor(ITEMS.trojan.key, name)
    const problems = []
    for (const phrase of EXPECT) {
      if (!texts.some((text) => phrase.test(text))) problems.push(`missing /${phrase.source}/`)
    }
    problems.push(...keepProblems(texts, BEFORE_ROWS.trojan, 'Trojan Tracker'))
    assert.equal(problems.length, 0, `Trojan Tracker (${name}) first problems: ` + JSON.stringify(problems.slice(0, 5)))
  }
})

test('vitality: the quest The Teacher appears as a route, every old dropper row kept', () => {
  const candidates = nameCandidates(ITEMS.vitality)
  for (const name of candidates) {
    const texts = rowsFor(ITEMS.vitality.key, name)
    console.log(`[AFTER] Vitality (${name}): rows=${texts.length} first=` + JSON.stringify(texts.slice(0, 3)) + ' last=' + JSON.stringify(texts.slice(-3)))
    const problems = []
    if (!texts.some((text) => /The Teacher/i.test(text))) {
      problems.push('missing The Teacher row; last 3 rows: ' + JSON.stringify(texts.slice(-3)))
    }
    problems.push(...keepProblems(texts.filter((text) => text.startsWith('Dropped by ')), VITALITY_BEFORE.map((place) => `Dropped by ${place}`), 'Vitality droppers'))
    assert.equal(problems.length, 0, `Vitality (${name}) first problems: ` + JSON.stringify(problems.slice(0, 5)))
  }
})

test('gorgon: Gokstad Officers added to both records, all other rows kept', () => {
  for (const item of [ITEMS.gorgonBlueprint, ITEMS.gorgonBuilt]) {
    const candidates = nameCandidates(item)
    const allTexts = candidates.flatMap((name) => rowsFor(item.key, name))
    console.log(`[AFTER] Gorgon ${item.label}: ` + JSON.stringify(rowsFor(item.key, candidates[candidates.length - 1])))
    for (const name of candidates) {
      const texts = rowsFor(item.key, name)
      const problems = []
      if (!texts.some((text) => /Gokstad Officers/.test(text))) problems.push('missing Gokstad Officers row')
      // Only the replaced "Dropped by ... Wardens." sentence may disappear;
      // every other measured before-row must survive verbatim.
      const stillAllowed = ['Blueprint: Dropped by Heavy Gunners, Arid Heavy Gunners, and Grineer Wardens.']
      problems.push(...keepProblems(
        texts,
        BEFORE_ROWS[item.label.includes('built') ? 'gorgonBuiltBefore' : 'gorgonBlueprintBefore'].filter((row) => !stillAllowed.includes(row)),
        `Gorgon (${name})`))
      assert.equal(problems.length, 0, `Gorgon ${item.label} (${name}) first problems: ` + JSON.stringify(problems.slice(0, 5)))
      // The replacement sentence keeps the old dropper names.
      const droppedBy = texts.find((text) => /Dropped by/.test(text) && /Gokstad/.test(text))
      for (const dropper of ['Heavy Gunner', 'Arid Heavy Gunner', 'Grineer Warden', 'Gokstad Officer']) {
        if (!droppedBy || !droppedBy.includes(dropper)) {
          assert.fail(`Gorgon (${name}): the Dropped-by sentence lost "${dropper}": ` + JSON.stringify(texts.filter((t) => /Dropped by/.test(t)).slice(0, 3)))
        }
      }
    }
  }
})

test('enkaus (Aspirant Zorba): rows unchanged while the game export stays silent on the location', () => {
  // Left as-is on purpose: ExportVendors.json's AspirantZorbaVendorManifest
  // has no location field, so the game data backs neither "Fortuna" nor
  // "any Relay". Pin the current drawer rows so a later change is a decision.
  const candidates = nameCandidates(ITEMS.enkausBlueprint)
  for (const name of candidates) {
    const texts = rowsFor(ITEMS.enkausBlueprint.key, name)
    const problems = keepProblems(texts, BEFORE_ROWS.enkaus, `Enkaus (${name})`)
    assert.equal(problems.length, 0, JSON.stringify(problems.slice(0, 5)))
  }
  const vendor = exportData?.ExportVendors?.['/Lotus/Types/Game/VendorManifests/Hubs/AspirantZorbaVendorManifest']
  assert.ok(vendor, 'AspirantZorbaVendorManifest should exist in ExportVendors')
  assert.equal(JSON.stringify(vendor).includes('Fortuna'), false, 'expected no Fortuna field in the vendor manifest')
  assert.equal(JSON.stringify(vendor).includes('Relay'), false, 'expected no Relay field in the vendor manifest')
})

test('override file stays valid JSON and the touched keys stay unique', () => {
  const raw = fs.readFileSync(OVERRIDES_PATH, 'utf8')
  let parsedFile
  assert.doesNotThrow(() => { parsedFile = JSON.parse(raw) }, 'override file must stay valid JSON')
  JSON.parse(raw) // for the count check below
  for (const key of [
    'Trojan Tracker', 'Vitality',
    '/Lotus/Weapons/Tenno/Rifle/HeavyRifle',
    '/Lotus/Types/Recipes/Weapons/GorgonBlueprint',
    '/Lotus/Types/Recipes/Weapons/EnkausBlueprint',
  ]) {
    // JSON.parse keeps the last duplicate silently, so count raw occurrences.
    const escaped = key.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const count = (raw.match(new RegExp(`"${escaped}":`, 'g')) || []).length
    assert.equal(count, 1, `${key} must appear exactly once, found ${count}`)
  }
  assert.ok(parsedFile.mods['Trojan Tracker'] && parsedFile.mods['Vitality'])
  assert.ok(parsedFile.components['/Lotus/Weapons/Tenno/Rifle/HeavyRifle'])
  assert.ok(parsedFile.components['/Lotus/Types/Recipes/Weapons/GorgonBlueprint'])
})

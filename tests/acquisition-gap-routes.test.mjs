import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

// TASK-59-OVERRIDES: prove the item drawer now shows the routes collected in
// tests/fixtures/proposed-routes-gaps.json after the hand-written override keys
// were added to src-tauri/data/assets/data/acquisition_overrides.json.
//
// The rows are read exactly the way the Inventory screen reads them
// (src/screens/Inventory.jsx: getAcquisitionInfo(itemUniqueName, item.name,
// dropIndex, overridesData, ...indexes) with overridesData = the real
// acquisition_overrides.json file).

const { exportsBundle: exportData, dict } = await loadRealHarness({ locale: 'en' })
const { buildAllAcquisitionIndexes } = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const { parseInventory } = await import('../src/lib/inventoryParser.js')

const indexes = buildAllAcquisitionIndexes(exportData)
const dropIndex = buildDropIndex(exportData)
const OVERRIDES_PATH = 'src-tauri/data/assets/data/acquisition_overrides.json'
const overridesData = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8'))
const fixture = JSON.parse(fs.readFileSync('tests/fixtures/proposed-routes-gaps.json', 'utf8'))

// Skip the mod record named on the task card (a different job) and any other mod-path entry.
const TARGETS = Object.entries(fixture).filter(([key]) => !/^\/Lotus\/Upgrades\/Mods\//.test(key))

// Two records are structurally unreachable by hand-written overrides: the code
// classifies the built Wrath Blade part and the built Amanata Handle part as
// "resource" items (isResourceItem -> resourceRoute), which forces the manual
// override text to null inside getAcquisitionInfoRaw (src/lib/acquisitionInfo.js
// ~line 1866), and no later branch renders it either. No data edit can make
// these two show a route, so they are pinned to their current (empty) state in
// the "empty by another rule" test below rather than failing the phrase test.
// TASK-59: the WeaponParts exemption in isResourceItem fixed these two, so nothing is pinned any more.
const RULE_DROPPED_RECORDS = new Set([])

// Rows shown BEFORE the data change (measured on the original data; see
// AGENT_REPORT.md). The snapshot is per record key and candidate display name,
// because the drawer result depends on the display name the screen passes.
const BEFORE_ROWS = {
  '/Lotus/Types/Recipes/Weapons/GrnSpiderSparringBlueprint': {
    'Korrudo Blueprint': ['Thumper Doma (Plains of Eidolon - 5%)'],
    'Korrudo': ['Thumper Doma (Plains of Eidolon - 5%)'],
  },
  '/Lotus/Weapons/Grineer/Melee/GrnSparring/GrnSpiderSparring/GrnSpiderSparring': {
    'Korrudo': ['Sold fully built in the in-game Market for 150 Platinum.'],
  },
  '/Lotus/Types/Recipes/Weapons/DuviriRifleBlueprint': {
    'Aeolak Blueprint': ['Void Flood'],
    'Aeolak': ['Void Flood'],
  },
  '/Lotus/Weapons/Tenno/LongGuns/TnRifleErsatz/TnRifleErsatzWeapon': {
    'Aeolak': ['Sold fully built in the in-game Market for 225 Platinum.'],
  },
  '/Lotus/Types/Recipes/Weapons/GorgonBlueprint': {
    'Gorgon Blueprint': ['Heavy Gunner Enemies (Grineer Missions - 1%)'],
    'Gorgon': ['Heavy Gunner Enemies (Grineer Missions - 1%)'],
  },
  '/Lotus/Weapons/Tenno/Rifle/HeavyRifle': {
    'Gorgon': ['As a drop from: Frontier Heavy Gunner (100%)'],
  },
  '/Lotus/Types/Recipes/Weapons/DuviriHeavyScytheBlueprint': {
    'Hespar Blueprint': ['Void Armageddon (Zariman - Rotation C, 10%)'],
    'Hespar': ['Void Armageddon (Zariman - Rotation C, 10%)'],
  },
  '/Lotus/Weapons/Tenno/Melee/HeavyScythe/DuviriScythe/DuviriHeavyScytheWeapon': {
    'Hespar': ['Sold fully built in the in-game Market for 225 Platinum.'],
  },
  '/Lotus/Types/Recipes/Weapons/SpinnerexBlueprint': {
    'Spinnerex Blueprint': ['Drop from: Isleweaver (Steel Path) (7.69%)'],
    'Spinnerex': ['Drop from: Isleweaver (Steel Path) (7.69%)'],
  },
  '/Lotus/Weapons/Tenno/Melee/Whips/SpiderWhip/SpiderWhipWeapon': {
    'Spinnerex': ['Sold fully built in the in-game Market for 170 Platinum.', 'As a drop from: Isleweaver (Steel Path) (7.69%)'],
  },
  '/Lotus/Types/Recipes/Weapons/DaxDuviriAsymmetricalLongBowPlayerWeaponBlueprint': {
    'Cinta Blueprint': ['Duviri Enigma Puzzles'],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Weapons/Tenno/Bows/DaxDuviriAsymetricalBow/DaxDuviriAsymmetricalLongBowPlayerWeapon': {
    'Cinta': ['Sold fully built in the in-game Market for 225 Platinum.'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowGripBlueprint': {
    'Cinta Blueprint': [],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowLowerLimbBlueprint': {
    'Cinta Blueprint': [],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowStringBlueprint': {
    'Cinta Blueprint': [],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowUpperLimbBlueprint': {
    'Cinta Blueprint': [],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowGrip': {
    'Cinta Grip': ['Built in the Foundry from a blueprint.', 'Build cost: 15,000 Credits.', 'Rush: 25 Platinum.', 'Components: 40x Kovnik, 6x Maw Fang, 50x Lamentus, 80x Aggristone.'],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowLowerLimb': {
    'Cinta Lower Limb': ['Built in the Foundry from a blueprint.', 'Build cost: 15,000 Credits.', 'Rush: 25 Platinum.', 'Components: 40x Eevani, 100x Ariette Scale, 50x Lamentus, 20x Silphsela.'],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowUpperLimb': {
    'Cinta Upper Limb': ['Built in the Foundry from a blueprint.', 'Build cost: 15,000 Credits.', 'Rush: 25 Platinum.', 'Components: 40x Yao Shrub, 60x Dracroot, 50x Lamentus, 80x Aggristone.'],
    'Cinta': ['Duviri Enigma Puzzles'],
  },
  '/Lotus/Weapons/Tenno/Shotgun/FullAutoShotgun': {
    'Boar': ['Sold fully built in the in-game Market for 225 Platinum.'],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/OrionScytheBladeBlueprint': {
    'Wrath Blade Blueprint': [],
    'Wrath Blade': [],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/OrionScytheBlade': {
    'Wrath Blade': [],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/NaginataHandleBlueprint': {
    'Amanata Handle Blueprint': [],
    'Amanata Handle': [],
  },
  '/Lotus/Types/Recipes/Weapons/WeaponParts/NaginataHandle': {
    'Amanata Handle': [],
  },
  '/Lotus/Types/Recipes/Weapons/DaxDuviriPolearmBlueprint': {
    'Edun Blueprint': ["Listed by Teshin's Cave in Duviri (part of the Edun bundle).", 'Price listed in the export: 50x Pathos Clamp.'],
    'Edun': ["Listed by Teshin's Cave in Duviri (part of the Edun bundle).", 'Price listed in the export: 50x Pathos Clamp.'],
  },
  '/Lotus/Weapons/Tenno/Melee/Polearms/DaxDuviriPolearm/DaxDuviriPolearmWeapon': {
    'Edun': ['Sold fully built in the in-game Market for 250 Platinum.', "Listed by Teshin's Cave in Duviri (part of the Edun bundle).", 'Price listed in the export: 50x Pathos Clamp.'],
  },
  '/Lotus/Types/Recipes/Weapons/DaxDuviriKatanaBlueprint': {
    'Syam Blueprint': ["Listed by Teshin's Cave in Duviri (part of the Syam bundle).", 'Price listed in the export: 50x Pathos Clamp.'],
    'Syam': ["Listed by Teshin's Cave in Duviri (part of the Syam bundle).", 'Price listed in the export: 50x Pathos Clamp.'],
  },
  '/Lotus/Weapons/Tenno/Melee/Swords/DaxDuviriKatana/DaxDuviriKatanaWeapon': {
    'Syam': ['Sold fully built in the in-game Market for 250 Platinum.', "Listed by Teshin's Cave in Duviri (part of the Syam bundle).", 'Price listed in the export: 50x Pathos Clamp.'],
  },
  '/Lotus/Types/Recipes/Weapons/EnkausBlueprint': {
    'Enkaus Blueprint': ['Listed by Aspirant Zorba (any Relay).', 'Price listed in the export: 1200x Atramentum.'],
    'Enkaus': ['Listed by Aspirant Zorba (any Relay).', 'Price listed in the export: 1200x Atramentum.'],
  },
  '/Lotus/Weapons/Tenno/LongGuns/TnInkRifle/TnInkRifleWeapon': {
    'Enkaus': ['Sold fully built in the in-game Market for 235 Platinum.', 'Listed by Aspirant Zorba (any Relay).', 'Price listed in the export: 1200x Atramentum.'],
  },
}

// Before rows that read as a vague single fragment do not survive the
// normalizer's "generic text" filter once a real route row exists; for those
// the replacement must still name the same route. Anything not listed here
// must appear verbatim afterwards.
const COVERED_BEFORE_ROWS = {
  'Thumper Doma (Plains of Eidolon - 5%)': /Thumper Doma/,
  'Heavy Gunner Enemies (Grineer Missions - 1%)': /Heavy Gunner/,
  'Void Flood': /Chrysalith/,
  'Void Armageddon (Zariman - Rotation C, 10%)': /Chrysalith/,
  'Drop from: Isleweaver (Steel Path) (7.69%)': /Isleweaver/,
  'As a drop from: Isleweaver (Steel Path) (7.69%)': /Isleweaver/,
  'Duviri Enigma Puzzles': /Enigma/i,
}

// Display names as the real inventory reports them for records the player owns;
// records absent from inventory fall back to the name the screens would build
// ("<Name> Blueprint" for blueprint records, otherwise "<Name>").
let inventoryNames = new Map()
try {
  const raw = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/user/inventory.json`, 'utf8'))
  const all = parseInventory(raw, exportData, dict, 'en', null).all || []
  for (const item of all) {
    const key = String(item.unique_name || item.uniqueName || '')
    if (!key) continue
    if (!inventoryNames.has(key)) inventoryNames.set(key, new Set())
    inventoryNames.get(key).add(String(item.name || ''))
  }
} catch (error) {
  console.error('inventory fallback:', error.message)
}

function displayNameCandidates(key, fallbackName) {
  const candidates = []
  for (const name of inventoryNames.get(key) || []) if (!candidates.includes(name)) candidates.push(name)
  if (key.endsWith('Blueprint')) {
    if (!candidates.includes(`${fallbackName} Blueprint`)) candidates.push(`${fallbackName} Blueprint`)
  }
  if (!candidates.includes(fallbackName)) candidates.push(fallbackName)
  return candidates.slice(0, 3)
}

function rowsFor(key, displayName) {
  const info = getAcquisitionInfo(key, displayName, dropIndex, overridesData,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex)
  return (info?.sources || []).map((source) => String(source.text || '')).filter(Boolean)
}

function getAcquisitionInfo(...args) {
  return infoModule.getAcquisitionInfo(...args)
}
const infoModule = await import('../src/lib/acquisitionInfo.js')

// The key phrase of each new route (one per weapon family, from the fixture).
const PHRASES = {
  Korrudo: [/Tusk Thumper Bull/],
  Aeolak: [/Chrysalith/],
  Gorgon: [/Heavy Gunner/],
  Hespar: [/Chrysalith/],
  Spinnerex: [/Isleweaver/, /Acrithis/],
  Cinta: [/Enigma/],
  Boar: [/Drekar/],
  'Wrath Blade': [/Pontis|Hunhow/],
  'Amanata Handle': [/Koumei/],
  Edun: [/Simaris/],
  Syam: [/Simaris/],
  Enkaus: [/Follie/],
}

test('every in-scope record shows a row for each new route', () => {
  const problems = []
  for (const [key, record] of TARGETS) {
    if (RULE_DROPPED_RECORDS.has(key)) continue
    const candidates = displayNameCandidates(key, record.name)
    const texts = candidates.flatMap((name) => rowsFor(key, name))
    for (const phrase of PHRASES[record.name] || []) {
      if (!texts.some((text) => phrase.test(text))) problems.push(`${key} (${record.name}): missing /${phrase.source}/`)
    }
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

test('no row that existed before is lost, and row counts do not shrink', () => {
  const problems = []
  for (const [key] of TARGETS) {
    const before = BEFORE_ROWS[key] || {}
    for (const [candidateName, beforeRows] of Object.entries(before)) {
      const afterRows = rowsFor(key, candidateName)
      if (afterRows.length < beforeRows.length) {
        problems.push(`${key} [${candidateName}]: rows went ${beforeRows.length} -> ${afterRows.length}`)
      }
      for (const beforeRow of beforeRows) {
        const cover = COVERED_BEFORE_ROWS[beforeRow]
        const stillThere = afterRows.some((text) => text === beforeRow)
        if (!stillThere && !(cover && afterRows.some((text) => cover.test(text)))) {
          problems.push(`${key} [${candidateName}]: lost row "${beforeRow}"`)
        }
      }
    }
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

test('records dropped by another rule stay pinned so the state is visible', () => {
  const problems = []
  for (const key of RULE_DROPPED_RECORDS) {
    const record = fixture[key]
    for (const candidateName of displayNameCandidates(key, record.name)) {
      const afterRows = rowsFor(key, candidateName)
      const routesShown = afterRows.filter((text) => (PHRASES[record.name] || []).some((phrase) => phrase.test(text)))
      if (routesShown.length > 0) {
        problems.push(`${key} [${candidateName}]: unexpectedly shows ${JSON.stringify(routesShown)} - re-check RULE_DROPPED_RECORDS`)
      }
    }
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

test('each new override key appears exactly once in the JSON file', () => {
  const raw = fs.readFileSync(OVERRIDES_PATH, 'utf8')
  JSON.parse(raw) // must stay valid JSON
  const problems = []
  for (const [key] of TARGETS) {
    const escaped = key.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const count = (raw.match(new RegExp(`"${escaped}":`, 'g')) || []).length
    if (count !== 1) problems.push(`${key}: occurs ${count} times`)
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

// Fresh per-record row dump for provenance (same pattern as tests/task38b-results.json).
test('record the current drawer rows for every in-scope record', () => {
  const report = TARGETS.map(([key, record]) => ({
    key,
    name: record.name,
    rows: displayNameCandidates(key, record.name).map((candidateName) => ({
      candidateName,
      texts: rowsFor(key, candidateName),
    })),
  }))
  fs.writeFileSync('tests/acquisition-gap-routes.diagnostics.json', JSON.stringify(report, null, 1))
})

// TASK-59-PARTS: the Inventory screen's "Wrath Blade" and "Amanata Handle"
// cards (category Part) showed only the DE reward-table line and never the
// hand-written vendor purchase rows from acquisition_overrides.json, nor the
// DE vendor-manifest purchase rows.
//
// This test reproduces the screen's drawer exactly:
// - the screen opens a card with lookupKey = item.real_unique_name ||
//   item.unique_name and displayName = item.name (src/screens/Inventory.jsx,
//   openItem memo); for these Part cards inventoryParser.js's parts bucket
//   sets real_unique_name to the part BLUEPRINT path and name to the
//   component display name ("Wrath Blade", "Amanata Handle");
// - the screen's dropIndex is built by the dataProcessing worker, which first
//   folds DE's converted drop tables into exportData.DropsAll (DE tables on);
// - the screen reads its overrides with read_file_bytes from the app data
//   root, i.e. <data root>/assets/data/acquisition_overrides.json - the
//   installed copy in the real preview folder, not the repository file. Both
//   variants are exercised below: the installed one is what the real app
//   shows today, the repository one is what the app will read once these
//   override keys ship with the next build.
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
const dropIdx = dropsModule.buildDropIndex(withDeDrops)
const { parseInventory } = await import('../src/lib/inventoryParser.js')

const REPO_OVERRIDES_PATH = 'src-tauri/data/assets/data/acquisition_overrides.json'
const REPO_OVERRIDES = JSON.parse(fs.readFileSync(REPO_OVERRIDES_PATH, 'utf8'))
const INSTALLED_OVERRIDES_PATH = `${DEFAULT_DATA_DIR}/assets/data/acquisition_overrides.json`
const INSTALLED_OVERRIDES = fs.existsSync(INSTALLED_OVERRIDES_PATH)
  ? JSON.parse(fs.readFileSync(INSTALLED_OVERRIDES_PATH, 'utf8'))
  : null

// The two cards, found through the exact same parse the screen uses.
const raw = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/user/inventory.json`, 'utf8'))
const parsed = parseInventory(raw, exportData, dict, 'en', null)
const cardFor = (componentLeaf, name) => (parsed.all || []).find((it) =>
  it.category === 'parts' && it.name === name && String(it.unique_name || '').endsWith(componentLeaf))
const cards = {
  'Wrath Blade': cardFor('OrionScytheBlade', 'Wrath Blade'),
  'Amanata Handle': cardFor('NaginataHandle', 'Amanata Handle'),
}
const EXPECT = {
  'Wrath Blade': {
    lookupKey: '/Lotus/Types/Recipes/Weapons/WeaponParts/OrionScytheBladeBlueprint',
    purchase: /Pontis Tower|Hunhow/i,
    reward: /Scoria's Angel/i,
  },
  'Amanata Handle': {
    lookupKey: '/Lotus/Types/Recipes/Weapons/WeaponParts/NaginataHandleBlueprint',
    purchase: /Koumei|Five Fates|Fate Pearl/i,
    reward: /Saya's Visions/i,
  },
}

function rowsFor(label, lookupKey, displayName, overrides) {
  const info = infoModule.getAcquisitionInfo(lookupKey, displayName, dropIdx, overrides,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex)
  const rows = (info?.sources || []).map((s) => ({
    label: String(s.text || (s.nodeName ?? s.relicName ?? '')),
    chance: s.chance ?? null,
    source: s.source || s.type || '',
  })).filter((r) => r.label)
  console.log(`[${label}] ${displayName} (${lookupKey}): ` + JSON.stringify(rows))
  return rows
}

const problems = (rows, expect) => {
  const texts = rows.map((r) => r.label + (r.chance != null ? ` (${(r.chance * 100).toFixed(1)}%)` : ''))
  const out = []
  if (!texts.some((t) => expect.purchase.test(t))) out.push(`no purchase row matching ${expect.purchase}; rows: ` + JSON.stringify(texts.slice(0, 5)))
  if (!texts.some((t) => expect.reward.test(t))) out.push(`no DE reward row matching ${expect.reward}; rows: ` + JSON.stringify(texts.slice(0, 5)))
  return out
}

test('the screen opens these cards with the blueprint path and the component name', () => {
  const found = []
  for (const [name, card] of Object.entries(cards)) {
    assert.ok(card, `card ${name} missing from the parsed inventory`)
    const lookupKey = card.real_unique_name || card.unique_name
    assert.equal(lookupKey, EXPECT[name].lookupKey, `screen lookupKey for ${name}`)
    assert.equal(card.name, name, `screen display name for ${name}`)
    found.push({ name, lookupKey, displayName: card.name, unique_name: card.unique_name })
  }
  console.log('SCREEN ARGS: ' + JSON.stringify(found))
})

test('screen drawer shows the vendor purchase AND the DE reward line (overrides the app actually reads)', { skip: !INSTALLED_OVERRIDES && 'installed overrides file not found' }, () => {
  const bad = []
  for (const [name, expect] of Object.entries(EXPECT)) {
    const card = cards[name]
    bad.push(...problems(rowsFor('installed-overrides', expect.lookupKey, card.name, INSTALLED_OVERRIDES), expect).map((p) => `${name}: ${p}`))
  }
  assert.equal(bad.length, 0)
})

test('same drawer answer with the repository override file (what ships with the next build)', () => {
  const bad = []
  for (const [name, expect] of Object.entries(EXPECT)) {
    const card = cards[name]
    bad.push(...problems(rowsFor('repo-overrides', expect.lookupKey, card.name, REPO_OVERRIDES), expect).map((p) => `${name}: ${p}`))
  }
  assert.equal(bad.length, 0)
})

// Keep the guarantee that the fix did not quietly drop the reward lines that
// the real screen already showed: every Scoria's Angel / Saya's Visions row
// present before the change must still be present after it.
const BEFORE_REWARD_ROWS = {
  '/Lotus/Types/Recipes/Weapons/WeaponParts/OrionScytheBladeBlueprint': [
    "Scoria's Angel",
  ],
  '/Lotus/Types/Recipes/Weapons/WeaponParts/NaginataHandleBlueprint': [
    "Saya's Visions",
  ],
}

test('no previously shown DE reward line is lost (installed overrides)', { skip: !INSTALLED_OVERRIDES && 'installed overrides file not found' }, () => {
  const bad = []
  for (const [key, rewards] of Object.entries(BEFORE_REWARD_ROWS)) {
    const card = Object.values(cards).find((c) => (c.real_unique_name || c.unique_name) === key)
    const rows = rowsFor('keep-check', key, card.name, INSTALLED_OVERRIDES)
    for (const reward of rewards) {
      if (!rows.some((r) => r.label.includes(reward))) bad.push(`${key} [${card.name}]: lost reward row "${reward}"`)
    }
  }
  assert.equal(bad.length, 0,'first 5: ' + JSON.stringify(bad.slice(0, 5)))
})

test('record the current drawer rows for both parts (diagnostics)', () => {
  const dump = {}
  for (const [name, expect] of Object.entries(EXPECT)) {
    dump[name] = {
      lookupKey: expect.lookupKey,
      installedOverrides: rowsFor('dump-installed', expect.lookupKey, cards[name].name, INSTALLED_OVERRIDES),
      repoOverrides: rowsFor('dump-repo', expect.lookupKey, cards[name].name, REPO_OVERRIDES),
    }
  }
  fs.writeFileSync('tests/acquisition-parts-screen.diagnostics.json', JSON.stringify(dump, null, 1))
})

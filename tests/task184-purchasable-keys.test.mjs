// TASK-184: the Abyssal Beacon and the three Grendel Locators (keys a player can buy)
// must each appear as exactly one Inventory card (Gear), with a picture and a short
// how-to-get line. Only the owner-approved keys may appear: no other ExportKeys entry.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const harness = await loadRealHarness({ dataDir, locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const { buildInventoryAllTab } = await import('../src/lib/inventoryAllTab.js')
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')

const rawInventory = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const parsed = parseInventory(rawInventory, harness.exportsBundle, harness.dict, 'en', null)
const allTab = buildInventoryAllTab(parsed)

const KEYS = [
  { key: '/Lotus/Types/Keys/SyndicateCacheHuntBaseKeyItem', name: 'Abyssal Beacon', picture: 'AbyssalBeacon.png', text: ['5,000 standing', 'Rank 2'] },
  { key: '/Lotus/Types/Keys/GrendelKeyA', name: 'Grendel Chassis Locator', picture: 'GrendelChassisLocator.png', text: ['25 Vitus Essence'] },
  { key: '/Lotus/Types/Keys/GrendelKeyB', name: 'Grendel Neuroptics Locator', picture: 'GrendelNeuropticsLocator.png', text: ['25 Vitus Essence'] },
  { key: '/Lotus/Types/Keys/GrendelKeyC', name: 'Grendel Systems Locator', picture: 'GrendelSystemsLocator.png', text: ['25 Vitus Essence'] },
]

function panelTexts(key, name) {
  const data = harness.exportsBundle
  const indexes = info.buildAllAcquisitionIndexes(data)
  const drops = buildDropIndex(data)
  return info.getAcquisitionInfo(
    key, name, drops, data.AcquisitionOverrides,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex,
  ).sources.map((r) => String(r.text || ''))
}

for (const k of KEYS) {
  test(k.name + ': one Gear card with the right name, owned state and picture', () => {
    const rows = allTab.filter((i) => i.unique_name === k.key)
    assert.equal(rows.length, 1, 'expected 1 card, found ' + rows.length)
    assert.equal(rows[0].name, k.name)
    assert.equal(rows[0].category, 'consumables')
    const ownedInRaw = (rawInventory.Keys ?? []).some((x) => x.ItemType === k.key)
    assert.equal(rows[0].owned, ownedInRaw)
    assert.equal(rows[0].image, 'asset-cache://browse.wf/wiki/' + k.picture)
    assert.ok(fs.existsSync(path.join('src-tauri/data/assets/ui/wiki', k.picture)), 'picture file missing')
  })

  test(k.name + ': the panel says how to buy it', () => {
    const texts = panelTexts(k.key, k.name)
    for (const needle of k.text) assert.ok(texts.join(' ').toLowerCase().includes(needle.toLowerCase()), needle + ' missing in ' + JSON.stringify(texts))
    assert.ok(!texts.join(' ').includes('Reward'), 'mission rewards must not be listed: ' + JSON.stringify(texts))
  })
}

test('no key card appears except the approved ones and the 8 recipe parts that were already there', () => {
  const keyCards = allTab.filter((i) => typeof i.unique_name === 'string' && /^\/Lotus\/Types\/Keys\//.test(i.unique_name))
  // These 8 were already listed before TASK-184 (parts of quests the player builds from recipes).
  const allowed = new Set([
    '/Lotus/Types/Keys/LimboQuest/LimboHelmetTheorem', '/Lotus/Types/Keys/LimboQuest/LimboSystemsTheorem',
    '/Lotus/Types/Keys/LimboQuest/LimboChassisTheorem', '/Lotus/Types/Keys/BardQuest/BardQuestSequencerItem',
    '/Lotus/Types/Keys/BardQuest/BardQuestSequencerPartA', '/Lotus/Types/Keys/BardQuest/BardQuestSequencerPartB',
    '/Lotus/Types/Keys/BardQuest/BardQuestSequencerPartC', '/Lotus/Types/Keys/MummyQuest/MummyArtifact01GearItem',
    '/Lotus/Types/Keys/WeeklyMissions/BaroWeeklyMission',
    '/Lotus/Types/Keys/Nightwave/GlassmakerBossFightKey',
    ...KEYS.map((k) => k.key),
  ])
  const extra = keyCards.filter((i) => !allowed.has(i.unique_name))
  assert.equal(extra.length, 0, 'first 5: ' + JSON.stringify(extra.slice(0, 5).map((i) => i.unique_name)))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { getRelicCatalog, getRelicRewards } from '../../src/lib/relicParser.js'
import { parseInventory } from '../../src/lib/inventoryParser.js'

const canon = (value) => String(value || '').replaceAll('/StoreItems/', '/')

test('Relics screen catalog and owned reward tiers match the saved DE export', async () => {
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
  const official = JSON.parse(await fs.readFile(path.join(dataDir, 'export/de/ExportRelicArcane_en.json'), 'utf8')).ExportRelicArcane
  const { exportsBundle, dict } = await loadRealHarness({ dataDir, locale: 'en' })
  const truth = new Map(official.filter((entry) => entry.relicRewards && entry.name?.endsWith(' Relic'))
    .map((entry) => [entry.uniqueName, entry]))
  const wrong = []
  let checked = 0
  const compare = (id, rewards, surface) => {
    const entry = truth.get(id)
    assert.ok(entry, `${surface}: no DE record for ${id}`)
    // DE can list the same item twice at different tiers (Meso D1 Forma).
    // Compare reward slots, not a single tier per item identity.
    const expected = entry.relicRewards.map((reward) => `${canon(reward.rewardName)}|${reward.rarity}`).sort()
    assert.equal(rewards.length, entry.relicRewards.length, `${surface}: missing rewards for ${entry.name}`)
    checked += rewards.length
    const actual = rewards.map((reward) => `${canon(reward.uniqueName)}|${reward.rarity}`).sort()
    if (JSON.stringify(actual) !== JSON.stringify(expected)) wrong.push(`${surface}: ${entry.name}: shows ${JSON.stringify(actual)}, DE says ${JSON.stringify(expected)}`)
  }

  for (const id of truth.keys()) compare(id, getRelicRewards(id, exportsBundle), 'all refinements')
  const catalog = getRelicCatalog(exportsBundle)
  assert.ok(catalog.length > 0)
  for (const relic of catalog) compare(relic.uniqueName, relic.rewards, 'catalog')

  const inventory = JSON.parse(await fs.readFile(path.join(dataDir, 'user/inventory.json'), 'utf8'))
  const owned = parseInventory(inventory, exportsBundle, dict, 'en', null).relics
  assert.ok(owned.length > 0, 'expected owned relics from the saved player inventory')
  for (const relic of owned) compare(relic.real_unique_name, relic.rewards, 'owned')
  for (const mismatch of wrong) console.log(mismatch)
  console.log(`Relics screen DE parity: ${truth.size} refinements, ${catalog.length} catalog relics, ${owned.length} owned relics, ${checked} rewards, ${wrong.length} mismatches`)
  assert.deepEqual(wrong, [])
})

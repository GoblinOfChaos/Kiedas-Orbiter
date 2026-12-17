import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const exportDir = path.join(DEFAULT_DATA_DIR, 'export')
const skip = fs.existsSync(exportDir) ? false : `Local game data folder is missing: ${exportDir}`
const canonical = (value) => value?.replace('/StoreItems/', '/') || ''
const targets = ['Spira Prime', 'Nidus Prime', 'Nikana Prime', 'Paris Prime', 'Saryn Prime']
let context

async function realCards() {
  if (context) return context
  const { buildPrimeResurgenceModel } = await import('../../src/lib/primeResurgence.js')
  const { relicRewardPool } = await import('../../src/lib/relicEntry.js')
  const exportData = Object.fromEntries([
    'dict', 'ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportCustoms',
    'ExportGear', 'ExportUpgrades', 'ExportRecipes', 'ExportResources', 'ExportRelics', 'ExportRewards',
  ].map((name) => [name, JSON.parse(fs.readFileSync(path.join(exportDir, `${name}.json`), 'utf8'))]))
  const resourceNames = new Map(Object.entries(exportData.ExportResources).map(([key, entry]) => [key, exportData.dict[entry.name]]))
  const targetResource = (uniqueName) => {
    const key = canonical(uniqueName)
    const name = resourceNames.get(key) || resourceNames.get(exportData.ExportRecipes[key]?.resultType)
    return targets.some((target) => name?.startsWith(`${target} `))
  }
  const trader = {
    inventory: Object.entries(exportData.ExportRelics)
      .filter(([key, relic]) => relicRewardPool(relic, exportData.ExportRewards, key)
        .some((reward) => targetResource(reward.type || reward.rewardItem)))
      .map(([uniqueName]) => ({ uniqueName })),
  }
  assert.ok(trader.inventory.length > 0, 'Saved game data must supply relics for the requested parts')
  context = { exportData, cards: buildPrimeResurgenceModel(trader, exportData, {}).equipment }
  return context
}

for (const target of targets) {
  test(`real game data: ${target} part and blueprint names match the game tables`, { skip }, async (t) => {
    const { exportData, cards } = await realCards()
    const card = cards.find((entry) => entry.name === target)
    assert.ok(card, `${target} card must exist`)
    const differences = []
    let checked = 0
    let mainBlueprints = 0
    for (const part of card.parts) {
      const key = canonical(part.uniqueName)
      const recipe = exportData.ExportRecipes[key]
      const resultType = canonical(recipe?.resultType) || key
      const isMainBlueprint = !!recipe && resultType === canonical(card.uniqueName)
      if (isMainBlueprint) mainBlueprints += 1
      // Component names come from resources; main blueprint names come from
      // the equipment they make. Both references use the saved game data.
      const reference = isMainBlueprint
        ? exportData.ExportWeapons[resultType] || exportData.ExportWarframes[resultType] || exportData.ExportSentinels[resultType]
        : exportData.ExportResources[resultType]
      assert.ok(reference?.name, `${part.uniqueName}: game name must exist`)
      const expected = (exportData.dict[reference.name] || exportData.dict[`/${reference.name}`] || reference.name).replace(/\s+Blueprint$/i, '').trim()
      assert.equal(typeof expected, 'string', `${part.uniqueName}: dictionary name must exist`)
      assert.ok(expected.trim(), `${part.uniqueName}: dictionary name must not be empty`)
      assert.ok(!expected.startsWith('/'), `${part.uniqueName}: game name must be translated`)
      assert.equal(part.isBlueprint, /Blueprint$/i.test(part.uniqueName), 'Keep the separate Blueprint label')
      checked += 1
      if (part.name !== expected) differences.push({ part: part.uniqueName, actual: part.name, expected })
    }
    assert.equal(mainBlueprints, 1, `${target} main blueprint row must be checked`)
    assert.ok(checked > mainBlueprints, `${target} must have resource-backed part rows`)
    t.diagnostic(`${target}: checked ${checked} rows, including ${mainBlueprints} main blueprint`)
    if (target === 'Spira Prime') {
      const names = card.parts.map((part) => part.name)
      assert.ok(names.includes('Spira Prime Blade'), 'Spira Prime Blade must be shown')
      assert.ok(names.includes('Spira Prime Pouch'), 'Spira Prime Pouch must be shown')
      assert.ok(names.every((name) => !name.includes('Li Dagger')), 'Spira part rows must never show Li Dagger')
    }
    if (target === 'Nidus Prime' || target === 'Saryn Prime') {
      assert.ok(card.parts.some((part) => part.name === `${target} Neuroptics`), `${target} Neuroptics must be shown`)
      assert.ok(card.parts.every((part) => !part.name.includes('Helmet')), `${target} part rows must never show Helmet`)
    }
    assert.deepEqual(differences, [], `${target}: all row names must match the game data`)
  })
}

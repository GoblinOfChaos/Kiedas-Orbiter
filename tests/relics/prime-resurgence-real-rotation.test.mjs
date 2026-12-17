import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const { buildPrimeResurgenceModel, canonicalPrimePath } = await import('../../src/lib/primeResurgence.js')
const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const exportData = Object.fromEntries([
  'dict', 'ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportCustoms',
  'ExportGear', 'ExportUpgrades', 'ExportRecipes', 'ExportResources', 'ExportRelics', 'ExportRewards', 'VaultTrader',
].map((name) => [name, JSON.parse(fs.readFileSync(path.join(dataDir, 'export', `${name}.json`), 'utf8'))]))
const inventory = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const akmagnusBlueprint = '/Lotus/Types/Recipes/Weapons/AkmagnusPrimeBlueprint'
const akmagnusRecipe = exportData.ExportRecipes[akmagnusBlueprint]
const baseGun = akmagnusRecipe.ingredients.find((entry) => entry.ProductCategory === 'Pistols').ItemType
const baseGunNeed = akmagnusRecipe.ingredients.filter((entry) => entry.ItemType === baseGun)
  .reduce((total, entry) => total + entry.ItemCount, 0)
const baseGunName = exportData.ExportWeapons[baseGun].name
const ownedGun = ['all', 'prime_parts', 'resources', 'consumables', 'consumables_catalog']
  .flatMap((key) => inventory[key] || []).find((entry) => canonicalPrimePath(entry.unique_name) === canonicalPrimePath(baseGun))
const haveGuns = Math.max(ownedGun?.quantity ?? 0, ownedGun?.crafted ?? 0)

function checkBaseGun(card) {
  assert.ok(card, 'Akmagnus Prime must appear')
  const guns = card.parts.filter((entry) => entry.uniqueName === baseGun)
  assert.equal(guns.length, 1, 'The two finished Magnus Prime guns must appear as one counted row')
  assert.equal(guns[0].name, baseGunName)
  assert.equal(guns[0].need, baseGunNeed, 'Count both repeated ingredients in the real recipe')
  assert.equal(guns[0].have, haveGuns, 'Count held guns from the real inventory')
  assert.equal(guns[0].owned, haveGuns >= baseGunNeed)
  assert.equal(guns[0].isBlueprint, false, 'The recipe needs finished guns, not blueprints')
  assert.ok(guns[0].relics.length > 0, 'Keep the relics used to build the base guns')
}

test('real saved trader rotation: Akmagnus Prime lists its finished base guns', (t) => {
  const model = buildPrimeResurgenceModel(exportData.VaultTrader, exportData, inventory)
  const card = model.equipment.find((entry) => entry.uniqueName === akmagnusRecipe.resultType)
  checkBaseGun(card)
  assert.deepEqual(card.parts.map((entry) => entry.uniqueName), [baseGun], 'Do not add the Akmagnus blueprint or link when their relic is not offered')
  t.diagnostic(`Saved rotation ends ${exportData.VaultTrader.expiry}; ${model.equipment.length} sets; ${baseGunName} needs ${baseGunNeed}`)
})

// Odonata is absent from the saved rotation. Offer the actual local relic
// catalog to exercise its return, without inventing relics or rewards.
const allRelics = { inventory: Object.keys(exportData.ExportRelics).map((uniqueName) => ({ uniqueName })) }
const allCards = buildPrimeResurgenceModel(allRelics, exportData, inventory).equipment

test('real relic catalog: Akmagnus Prime keeps its blueprint, link and two base guns', () => {
  const card = allCards.find((entry) => entry.uniqueName === akmagnusRecipe.resultType)
  checkBaseGun(card)
  const link = akmagnusRecipe.ingredients.find((entry) => entry.ProductCategory === 'MiscItems').ItemType
  assert.deepEqual(new Set(card.parts.map((entry) => entry.uniqueName)), new Set([akmagnusBlueprint, baseGun, link]))
})

test('real relic catalog: Odonata Prime shows its plain game name without the ARCHWING tag', () => {
  const odonataPath = '/Lotus/Powersuits/Archwing/PrimeJetPack/PrimeJetPack'
  const savedName = exportData.ExportWarframes[odonataPath].name
  const translatedName = exportData.dict[savedName] || savedName
  assert.match(translatedName, /<ARCHWING>/, 'Exercise the tagged name from the real local data')
  const card = allCards.find((entry) => entry.uniqueName === odonataPath)
  assert.ok(card, 'Odonata Prime must appear when its actual relics are offered')
  assert.equal(card.name, translatedName.replace(/<[^>]*>/g, '').trim())
  assert.equal(card.name, 'Odonata Prime')
  assert.ok(card.parts.length > 0, 'Keep its available pieces')
  assert.ok(card.parts.every((entry) => !/<[^>]*>/.test(entry.name)), 'Piece names must also be free of tags')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const haveRealData = fs.existsSync(path.join(DEFAULT_DATA_DIR, 'export/ExportRelics.json'))
  && fs.existsSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'))

const { exportsBundle, dict } = await loadRealHarness({ locale: 'en' })
const { buildPrimeResurgenceModel } = await import('../../src/lib/primeResurgence.js')
const { parseInventory } = await import('../../src/lib/inventoryParser.js')

const rawInventory = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
const inventoryData = parseInventory(rawInventory, exportsBundle, dict, 'en', null)

const akmagnusBlueprint = '/Lotus/Types/Recipes/Weapons/AkmagnusPrimeBlueprint'
const akmagnusRecipe = exportsBundle.ExportRecipes[akmagnusBlueprint]
const baseGun = akmagnusRecipe.ingredients.find((i) => !i.ItemType.includes('/Recipes/')).ItemType
const baseGunNeed = akmagnusRecipe.ingredients
  .filter((i) => i.ItemType === baseGun)
  .reduce((total, i) => total + (i.ItemCount ?? 1), 0)
const gunNameKey = exportsBundle.ExportWeapons[baseGun]?.name
const expectedGunName = String(dict[gunNameKey] || gunNameKey || '').replace(/<[^>]*>/g, '').trim()

const cleanTags = (value) => String(value ?? '').replace(/<[^>]*>/g, '').trim()

function akmagnusCard(model) {
  return model.equipment.find((card) => card.uniqueName === akmagnusRecipe.resultType)
}

test('real saved trader rotation: Akmagnus Prime card lists its finished base guns as a real piece', { skip: !haveRealData }, (t) => {
  const model = buildPrimeResurgenceModel(exportsBundle.VaultTrader, exportsBundle, inventoryData)
  const card = akmagnusCard(model)
  assert.ok(card, 'Akmagnus Prime card must exist on the saved rotation')
  const guns = card.parts.filter((part) => part.uniqueName === baseGun)
  assert.equal(guns.length, 1, 'the two base guns must be one counted row')
  assert.equal(guns[0].name, expectedGunName, `part name must be the plain game name (${expectedGunName})`)
  assert.ok(!/<[^>]*>/.test(guns[0].name), 'part name must not contain game text tags')
  assert.equal(guns[0].need, baseGunNeed, 'repeated ingredients in the real recipe must be summed')
  assert.equal(guns[0].isBlueprint, false, 'the recipe consumes finished guns, not blueprints')
  const held = [...(inventoryData.all || []), ...(inventoryData.secondary || []), ...(inventoryData.primary || []), ...(inventoryData.melee || [])]
    .find((item) => item.unique_name?.replace('/StoreItems/', '/').toLowerCase() === baseGun.toLowerCase())
  const haveGuns = Math.max(held?.quantity ?? 0, held?.crafted ?? 0)
  assert.equal(guns[0].have, haveGuns)
  assert.equal(guns[0].owned, haveGuns >= baseGunNeed)
  t.diagnostic(`rotation ends ${exportsBundle.VaultTrader?.expiry}; ${model.equipment.length} sets; ${guns[0].name} need=${guns[0].need} have=${guns[0].have}`)
})

test('real full relic catalog: Akmagnus Prime keeps blueprint, link and base guns', { skip: !haveRealData }, () => {
  const allRelics = { inventory: Object.keys(exportsBundle.ExportRelics).map((uniqueName) => ({ uniqueName })) }
  const model = buildPrimeResurgenceModel(allRelics, exportsBundle, inventoryData)
  const card = akmagnusCard(model)
  assert.ok(card, 'Akmagnus Prime card must exist when its relics are offered')
  const link = akmagnusRecipe.ingredients.find((i) => i.ItemType.includes('/Recipes/') && /Link$/i.test(i.ItemType)).ItemType
  assert.deepEqual(
    new Set(card.parts.map((part) => part.uniqueName)),
    new Set([akmagnusBlueprint, baseGun, link]),
  )
})

test('real full relic catalog: Odonata Prime card name has no ARCHWING tag', { skip: !haveRealData }, () => {
  const odonataPath = '/Lotus/Powersuits/Archwing/PrimeJetPack/PrimeJetPack'
  const savedName = exportsBundle.ExportWarframes[odonataPath]?.name
  const translated = dict[savedName] || savedName
  assert.match(translated, /<ARCHWING>/, 'the real local data must exercise the tagged name')
  const allRelics = { inventory: Object.keys(exportsBundle.ExportRelics).map((uniqueName) => ({ uniqueName })) }
  const model = buildPrimeResurgenceModel(allRelics, exportsBundle, inventoryData)
  const card = model.equipment.find((entry) => entry.uniqueName === odonataPath)
  assert.ok(card, 'Odonata Prime card must exist when its real relics are offered')
  assert.equal(card.name, cleanTags(translated))
  assert.equal(card.name, 'Odonata Prime')
  assert.ok(card.parts.length > 0, 'Odonata Prime keeps its available pieces')
  assert.ok(card.parts.every((part) => !/<[^>]*>/.test(part.name)), 'piece names must be tag-free too')
})

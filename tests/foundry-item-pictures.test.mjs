import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const harness = await loadRealHarness({ dataDir, locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const parsed = parseInventory(JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8')), harness.exportsBundle, harness.dict, 'en', null)
const lists = ['misc', 'appearance', 'gear', 'landing_craft', 'primary', 'warframe', 'secondary', 'melee', 'modular', 'arch'].map((name) => `foundry_${name}_catalog`)
const rows = lists.flatMap((list) => parsed[list] ?? [])
const pictures = {
  '/Lotus/Types/Keys/CorpusCaptureKey': '/Lotus/Interface/Icons/StoreIcons/LevelKeys/CorpusVoidKey.png',
  '/Lotus/Types/Keys/NightmareKeyShipyardsRetrieval': 'ItemFallbacks/TethraShieldCipher.png',
  '/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpWeapon': '/Lotus/Interface/Icons/StoreIcons/Operator/Amps/SentTrainingAmpAssembled.png',
}

test('every Foundry catalog item has a picture', () => {
  const missing = rows.filter((item) => !item.image)
  assert.equal(missing.length, 0, `Missing ${missing.length}; first 5: ${JSON.stringify(missing.slice(0, 5).map((item) => item.unique_name))}`)
})

test('the three requested items and their recipes use the expected pictures', () => {
  for (const [name, picture] of Object.entries(pictures)) {
    const row = rows.find((item) => item.unique_name === name)
    const recipe = (parsed.craftable ?? []).find((item) => item.resultType === name)
    assert.ok(row, `Missing catalog item ${name}`)
    assert.ok(recipe, `Missing recipe ${name}`)
    assert.ok(row.image?.includes(picture), `Wrong catalog picture for ${name}: ${row.image}`)
    assert.ok(recipe.image?.includes(picture), `Wrong recipe picture for ${name}: ${recipe.image}`)
  }
})

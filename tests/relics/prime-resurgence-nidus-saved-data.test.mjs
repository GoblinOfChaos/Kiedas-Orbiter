import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
const { buildPrimeResurgenceModel, canonicalPrimePath } = await import('../../src/lib/primeResurgence.js')

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const inventory = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const blueprint = '/Lotus/Types/Recipes/WarframeRecipes/NidusPrimeHelmetBlueprint'
const readExport = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, 'export', `${name}.json`), 'utf8'))
const result = readExport('ExportRecipes')[blueprint].resultType
const expected = readExport('dict')[readExport('ExportResources')[result].name]
let exportsPromise
const runtimeExports = () => exportsPromise ??= loadRealHarness({ dataDir, locale: 'en' })
  .then((harness) => harness.exportsBundle)

function checkNidus(trader, exports, t) {
  assert.equal(expected, 'Nidus Prime Neuroptics', 'Use the official resource name and dictionary')
  assert.equal(exports.ExportRecipes[blueprint].resultType, result)
  const cards = buildPrimeResurgenceModel(trader, exports, inventory).equipment
  const card = cards.find((entry) => entry.parts.some((part) => canonicalPrimePath(part.uniqueName) === canonicalPrimePath(blueprint)))
  assert.ok(card, 'The actual relic offers must produce a Nidus card')
  const rows = card.parts.filter((part) => canonicalPrimePath(part.uniqueName) === canonicalPrimePath(blueprint))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, expected)
  assert.equal(rows[0].isBlueprint, true, 'Keep the separate Blueprint label')
  assert.ok(rows[0].relics.length > 0)
  assert.ok(card.parts.every((part) => !part.name.includes('Helmet')))
  t.diagnostic(JSON.stringify({ name: card.name, missing: card.parts.filter((part) => !part.owned).length, parts: card.parts.map(({ name, have, need }) => ({ name, have, need })), neuropticsRelics: rows[0].relics }))
}

test('saved trader and player inventory: Nidus names survive the screen data preparation', async (t) => {
  const exports = await runtimeExports()
  assert.ok(exports.VaultTrader?.inventory?.length, 'Read the saved trader rather than a made-up offer')
  checkNidus(exports.VaultTrader, exports, t)
  t.diagnostic(`Saved trader expiry: ${exports.VaultTrader.expiry}`)
})

test('full saved relic catalog: other offered item addresses keep the Nidus Neuroptics name', async (t) => {
  const exports = await runtimeExports()
  // These are real local relic addresses and rewards, including StoreItems
  // aliases; only their availability is widened beyond the saved rotation.
  const trader = { inventory: Object.keys(exports.ExportRelics).map((uniqueName) => ({ uniqueName })) }
  checkNidus(trader, exports, t)
})

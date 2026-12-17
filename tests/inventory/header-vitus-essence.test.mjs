import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parseInventory } from '../../src/lib/inventoryParser.js'

const readJson = (file) => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8'))
const resources = readJson('../../node_modules/warframe-public-export-plus/ExportResources.json')
const dict = readJson('../../node_modules/warframe-public-export-plus/dict.en.json')
const images = readJson('../../node_modules/warframe-public-export-plus/ExportImages.json')
const vitusPath = Object.keys(resources).find((key) => dict[resources[key].name] === 'Vitus Essence')
assert.ok(vitusPath, 'The bundled DE export must identify the currency by its official name')
assert.equal(resources[vitusPath].productCategory, 'MiscItems')
const decorationPath = Object.keys(resources).find((key) => dict[resources[key].name] === 'Vitus Essence Decoration')
assert.ok(decorationPath)

function accountFor(raw, language = dict) {
  const exports = {
    ExportResources: { [vitusPath]: resources[vitusPath], [decorationPath]: resources[decorationPath] },
    ExportImages: images,
    dict: language,
  }
  return parseInventory(raw, exports, language, 'en').account
}

test('header currency reads the official Vitus Essence item rather than the decoration', () => {
  const account = accountFor({ MiscItems: [
    { ItemType: vitusPath, ItemCount: 1234 },
    { ItemType: decorationPath, ItemCount: 99 },
  ] })
  assert.equal(account.vitus_essence, 1234)
  assert.equal(account.vitus_essence_name, dict[resources[vitusPath].name])
  assert.match(account.vitus_essence_image, /^asset-cache:\/\/content\.warframe\.com\/PublicExport/)
})

test('zero and missing balances retain the official name and icon', () => {
  for (const raw of [{}, { MiscItems: [] }, { MiscItems: [{ ItemType: vitusPath, ItemCount: 0 }] }]) {
    const account = accountFor(raw)
    assert.equal(account.vitus_essence, 0)
    assert.equal(account.vitus_essence_name, dict[resources[vitusPath].name])
    assert.match(account.vitus_essence_image, /^asset-cache:\/\/content\.warframe\.com\/PublicExport/)
  }
})

test('Vitus Essence follows the supplied official language dictionary', () => {
  const french = readJson('../../node_modules/warframe-public-export-plus/dict.fr.json')
  assert.equal(accountFor({}, french).vitus_essence_name, french[resources[vitusPath].name])
})

test('Inventory header connects the Vitus Essence name, image and formatted balance', () => {
  const source = fs.readFileSync(new URL('../../src/screens/Inventory.jsx', import.meta.url), 'utf8')
  const header = source.slice(source.indexOf('export function renderHeaderStats'))
  const widget = header.match(/<StatWidget\s+[^>]*label=\{vitus_essence_name\}[^>]*\/>/)?.[0]
  assert.ok(widget, 'Inventory header must include a Vitus Essence widget')
  assert.match(widget, /icon=\{vitus_essence_image\}/)
  assert.match(widget, /value=\{formatNumber\(vitus_essence, locale\)\}/)
  for (const field of ['vitus_essence', 'vitus_essence_name', 'vitus_essence_image']) {
    assert.ok(header.slice(0, header.indexOf('const iconSrc')).includes(field))
  }
})

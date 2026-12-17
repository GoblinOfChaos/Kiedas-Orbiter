import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'
import { buildHonoriaItems, cleanWikiText } from '../src/lib/honoriaItems.js'

test('titles use saved ownership and wiki names and prices', async () => {
  const { exportsBundle } = await loadRealHarness({ locale: 'en' })
  const wiki = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/honorias.json', 'utf8'))
  const inventory = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/user/inventory.json`, 'utf8'))
  const norm = (value) => value.replaceAll('/StoreItems/', '/').toLowerCase()
  const owned = new Set((inventory.FlavourItems || []).map((entry) => entry.ItemType).filter(Boolean).map(norm))
  const items = buildHonoriaItems(exportsBundle, owned, wiki)
  assert.equal(items.length, 219)
  const ack = items.filter((item) => item.name === 'Ack-Ack')
  assert.equal(ack.length, 1)
  assert.equal(ack[0].uniqueName, '/Lotus/Types/Items/Titles/AirHunterTitle')
  assert.equal(ack[0].owned, owned.has(norm(ack[0].uniqueName)))
  const unowned = items.find((item) => !owned.has(norm(item.uniqueName)))
  assert.ok(unowned)
  assert.equal(unowned.owned, false)
  const names = new Map(wiki.titles.map((item) => [norm(item.uniqueName), item.name]))
  const wrong = items.filter((item) => item.name === 'Honoria' && names.get(norm(item.uniqueName)) && names.get(norm(item.uniqueName)) !== 'Honoria')
  assert.equal(wrong.length, 0, `first 5: ${JSON.stringify(wrong.slice(0, 5))}`)
  assert.match(items.find((item) => item.name === 'Abyssal Thorn').acquisitionText, /75 Vainthorn/)
})

test('panel text is plain words: no wiki codes, no raw currency codes, no repeated cost', async () => {
  const { exportsBundle } = await loadRealHarness({ locale: 'en' })
  const wiki = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/honorias.json', 'utf8'))
  const items = buildHonoriaItems(exportsBundle, new Set(), wiki)
  for (const item of items) {
    assert.doesNotMatch(item.acquisitionText, /\{\{|\}\}|\[http|hover=/, item.name)
    assert.doesNotMatch(item.acquisitionText, /\b(sc|cc)\b/, item.name)
  }
  const find = (n) => items.find((item) => item.name === n).acquisitionText
  assert.equal(find('Defender of the Earth'), 'Purchased from New Loka at Rank 5 for 5,000 Standing.')
  assert.match(find('Busy Monologuing'), /^Collect a special piece of loot in Fables & Frontiers\. \(Obtain Commander Nach/)
  assert.equal(cleanWikiText('250 {{WF|Harrow}} Chassis Blueprints'), '250 Harrow Chassis Blueprints')
})

test('the Honoria tab is wired right after Glyph with the English label Honoria', () => {
  const screen = fs.readFileSync('src/screens/Cosmetics.jsx', 'utf8')
  const kinds = /const KIND_VALUES = \[([^\]]*)\]/.exec(screen)[1]
  assert.ok(kinds.indexOf("'honoria'") > kinds.indexOf("'glyph'") && kinds.indexOf("'honoria'") !== -1)
  assert.ok(/honoria: 'cosmetics\.kind_honoria'/.test(screen))
  const en = JSON.parse(fs.readFileSync('src/lib/i18n/en.json', 'utf8'))
  assert.equal(en.ui['cosmetics.kind_honoria'], 'Honoria')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'
import { buildCapturaItems } from '../src/lib/capturaItems.js'

test('captura scenes use saved ownership and wiki details', async () => {
  const { exportsBundle } = await loadRealHarness({ locale: 'en' })
  const wiki = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/captura-scenes.json', 'utf8'))
  const inventory = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/user/inventory.json`, 'utf8'))
  const norm = (value) => value.replaceAll('/StoreItems/', '/').toLowerCase()
  const owned = new Set((inventory.MiscItems || []).map((entry) => entry.ItemType).filter(Boolean).map(norm))

  const items = buildCapturaItems(exportsBundle, owned, wiki)
  assert.equal(items.length, 205)

  const castleTown = items.filter((item) => item.name === 'Castle Town Scene')
  assert.equal(castleTown.length, 1)
  assert.equal(castleTown[0].owned, owned.has(norm(castleTown[0].uniqueName)))

  const unowned = items.find((item) => !owned.has(norm(item.uniqueName)))
  assert.ok(unowned)
  assert.equal(unowned.owned, false)

  const lyonDate = items.find((item) => item.name === "Lyon's Chrysalith Date")
  assert.ok(lyonDate)
  assert.match(lyonDate.acquisitionText, /inbox/i)

  const normName = (name) => name.replace(/[\u2018\u2019]/g, "'")
  const archive = items.find((item) => normName(item.name) === "Albrecht's Archive Scene")
  assert.ok(archive)
  assert.match(archive.acquisitionText, /25,000 Standing/)

  const amphitheater = items.find((item) => item.name === 'Amphitheater Scene')
  assert.ok(amphitheater)
  assert.ok(amphitheater.acquisitionText.length > 0)
  assert.match(amphitheater.acquisitionText, /Acrithis/)
})

test('the Captura tab is wired right after Honoria with the English label Captura', () => {
  const screen = fs.readFileSync('src/screens/Cosmetics.jsx', 'utf8')
  const kinds = /const KIND_VALUES = \[([^\]]*)\]/.exec(screen)[1]
  const honoriaIdx = kinds.indexOf("'honoria'")
  const capturaIdx = kinds.indexOf("'captura'")
  assert.ok(honoriaIdx !== -1 && capturaIdx > honoriaIdx)
  assert.equal(kinds.slice(honoriaIdx, capturaIdx + "'captura'".length), "'honoria', 'captura'")
  assert.ok(/captura: 'cosmetics\.kind_captura'/.test(screen))
  const en = JSON.parse(fs.readFileSync('src/lib/i18n/en.json', 'utf8'))
  assert.equal(en.ui['cosmetics.kind_captura'], 'Captura')
})

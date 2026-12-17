import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { WIKI_VERIFIED_ACQUISITIONS } from '../../src/lib/wikiVerifiedAcquisitions.js'

const FOUNDERS = [
  ['/Lotus/Powersuits/Excalibur/ExcaliburPrime', 'Excalibur Prime'],
  ['/Lotus/Weapons/Tenno/Pistol/LatoPrime', 'Lato Prime'],
  ['/Lotus/Weapons/Tenno/Melee/LongSword/SkanaPrime', 'Skana Prime'],
]

test('Founders primes show in the full Inventory list (owned or not) on the real save', async () => {
  const { exportsBundle, dict, repo } = await loadRealHarness({ locale: 'en' })
  const { parseInventory } = await import(path.join(repo, 'src/lib/inventoryParser.js'))
  const raw = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
  const all = parseInventory(raw, exportsBundle, dict, 'en', null).all || []
  assert.ok(all.length > 1000, 'real catalog loaded')
  for (const [un, name] of FOUNDERS) {
    const rows = all.filter((i) => i.unique_name === un)
    assert.equal(rows.length >= 1, true, `${name} must be listed`)
    assert.equal(rows[0].name, name)
  }
})

test('Lato Prime and Skana Prime acquisition text matches the saved wiki page', () => {
  const wiki = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/wiki-page-acquisition.json', 'utf8'))
  for (const [un, name] of FOUNDERS.slice(1)) {
    const entry = WIKI_VERIFIED_ACQUISITIONS.get(un)
    assert.ok(entry, `${name} needs a wiki acquisition entry`)
    assert.equal(entry.text, wiki[name].text)
    assert.equal(entry.url, wiki[name].url)
  }
})

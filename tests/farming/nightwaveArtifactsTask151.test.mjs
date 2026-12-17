import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'

test('Nightwave artifacts add one first row and preserve every other source', async t => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
  const ix = buildAllAcquisitionIndexes(harness.exportsBundle)
  const di = buildDropIndex(harness.exportsBundle)
  const { discoverSubjects } = await import('../../scripts/item-completeness.mjs')
  const subjects = discoverSubjects(harness)
  const overrides = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/acquisition_overrides.json', 'utf8'))
  const expected = {
    Alertium: 'Always available from the Nightwave shop (5 for 15 Nightwave Creds).',
    Kuva: 'Always available from the Nightwave shop (10,000 for 50 Nightwave Creds).',
  }
  for (const leaf of ['OrokinCatalyst', 'OrokinCatalystBlueprint', 'OrokinReactor', 'OrokinReactorBlueprint']) expected[leaf] = 'Always available from the Nightwave shop for 75 Nightwave Creds.'
  for (const part of ['Chassis', 'Helmet', 'Systems']) {
    expected[`Trapper${part}Blueprint`] = 'Always available from the Nightwave shop for 25 Nightwave Creds.'
    expected[`Trapper${part}Component`] = 'Blueprint is always available from the Nightwave shop for 25 Nightwave Creds.'
  }
  for (const part of ['', 'Avionics', 'Engines', 'Fuselage']) {
    expected[`NoraShip${part}Blueprint`] = 'Always available from the Nightwave shop for 35 Nightwave Creds.'
    expected[`NoraShip${part}${part ? 'Component' : ''}`] = 'Blueprint is always available from the Nightwave shop for 35 Nightwave Creds.'
  }
  const items = new Map()
  function collect(value) {
    if (typeof value === 'string' && value.startsWith('/Lotus/') && expected[value.split('/').at(-1)] && !value.includes('/StoreItems/')) items.set(value.split('/').at(-1), value)
    else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) { collect(key); collect(child) }
  }
  collect(harness.exportsBundle)
  const flat = rows => (rows || []).flatMap(row => row.sources ? flat(row.sources) : [row])
  const drawers = {}
  for (const leaf of Object.keys(expected)) {
    const uniqueName = items.get(leaf)
    assert.ok(uniqueName, `Missing game id: ${leaf}`)
    const name = subjects.find(item => item.uniqueName === uniqueName)?.name || leaf
    const result = getAcquisitionInfo(uniqueName, name, di, overrides,
      ix.recipeResultIndex, ix.marketIndex, ix.bundleIndex, ix.syndicateIndex,
      ix.wikiSigilIndex, ix.wikiVendorIndex, ix.wikiTennoGenIndex, ix.wikiBaroIndex,
      ix.exportVendorIndex, ix.alwaysAvailableIndex, ix.glyphSupplementIndex,
      ix.wikiBlueprintIndex, ix.wikiResearchIndex, ix.relicStateIndex, ix.wikiResourceIndex,
      ix.wikiPageAcquisitionIndex, ix.wikiAcquisitionStatusIndex, ix.exaltedWeaponIndex, ix.exportComponentIndex)
    drawers[leaf] = { uniqueName, name, rows: flat(result.sources) }
  }
  // The "before" drawers (real data on 2026-12-01, before the Nightwave line was added) are a saved fixture,
  // so the test gives the same answer in every folder and never writes files.
  const before = JSON.parse(fs.readFileSync(new URL('../fixtures/nightwave-drawers-before.json', import.meta.url), 'utf8'))
  const seasonLine = (leaf, row) => /^(Trapper|NoraShip)/.test(leaf)
    && /Nora's Mix Vol\.|Amir's Shockwave/.test(row.text || '')
  for (const [leaf, drawer] of Object.entries(drawers)) await t.test(leaf, () => {
    assert.equal(drawer.rows[0]?.text, expected[leaf])
    assert.ok(drawer.rows.every(row => !/Nora's Mix Vol\.|Amir's Shockwave/.test(row.text || '')), `${leaf}: season currency remains`)
    assert.ok(before, 'Saved before drawer required')
    const kept = before[leaf].rows.filter(row => !seasonLine(leaf, row))
    assert.equal(drawer.rows.length, kept.length + 1, `${leaf}: row count`)
    assert.equal(drawer.rows.filter(row => row.chance != null).length, before[leaf].rows.filter(row => row.chance != null).length, `${leaf}: chance count`)
    for (let i = 0; i < kept.length; i++) assert.equal(JSON.stringify(drawer.rows[i + 1]), JSON.stringify(kept[i]), `${leaf}: original row ${i} changed`)
  })
})

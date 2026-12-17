import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'

test('all 23 glyph drawers', async t => {
const harness = await loadRealHarness({ locale: 'en' })
const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
const ix = buildAllAcquisitionIndexes(harness.exportsBundle)
const di = buildDropIndex(harness.exportsBundle)
const { discoverSubjects } = await import('../../scripts/item-completeness.mjs')
const subjects = discoverSubjects(harness)
const overrides = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/acquisition_overrides.json', 'utf8'))
const flat = rows => (rows || []).flatMap(row => row.sources ? flat(row.sources) : [row])
const checks = [
  ['Nava Glyph', /not currently obtainable/i, /Starter Pack/i],
  ['Kumuda Glyph', /not currently obtainable/i, /Starter Pack/i],
  ['Railjack In Action Glyph', /not currently obtainable/i, /Empyrean Supporter Pack/i],
  ['Gauss In Action Glyph', /Teshin.*Steel Path Honors.*15 Steel Essence/i],
  ['Grendel In Action Glyph', /Teshin.*Steel Path Honors.*15 Steel Essence/i],
  ['Protea in Action Glyph', /Teshin.*Steel Path Honors.*15 Steel Essence/i, /Fortuna.*Valentine.*5 Debt-Bonds/i],
  ['Xaku in Action Glyph', /Teshin.*Steel Path Honors.*15 Steel Essence/i, /Fortuna.*Valentine.*5 Debt-Bonds/i],
  ['Grineer Queens Glyph', /complet.*The War Within/i],
  ['Kuria Glyph', /scann.*75%.*Kuria/i],
  ['Umbra In Action Glyph', /(?:in-game )?Market.*20 Platinum/i],
  ['Inktober Glyph', /Tennotober.*contest/i, /not currently obtainable/i],
  ['Ten Year Glyph', /10 Year Anniversary Art Showcase/i, /not currently obtainable|past/i],
  ...['Vor', 'Factions', 'Nihil', "Jack O'Naut", 'Regor'].map(name => [`${name} Recall Glyph`, /Recall[: ]+Ten[- ]Zero/i, /not currently obtainable/i]),
  ['Citrine in Action Glyph', /Otak.*100 Rania Crystal Fragment.*100 Belric Crystal Fragment/i],
  ['TennoGen Decennial Glyph', /player.*inbox/i],
  ['Digital Extremes Glyph', /exclusive.*Digital Extremes.*employees/i],
  ["Albrecht's Treasures Glyph", /not currently obtainable/i, /Sanctum Supporter Pack/i],
  ['Excalibur Umbra Glyph - Bright', /10 Platinum/i],
  ['Excalibur Umbra Glyph - Dark', /10 Platinum/i],
]

for (const [name, ...patterns] of checks) {
  await t.test(`${name} drawer shows its documented source`, () => {
    const subject = subjects.find(item => item.name.toLowerCase() === name.toLowerCase())
    assert.ok(subject, `Missing real item: ${name}`)
    const result = getAcquisitionInfo(subject.uniqueName, subject.name, di, overrides,
      ix.recipeResultIndex, ix.marketIndex, ix.bundleIndex, ix.syndicateIndex,
      ix.wikiSigilIndex, ix.wikiVendorIndex, ix.wikiTennoGenIndex, ix.wikiBaroIndex,
      ix.exportVendorIndex, ix.alwaysAvailableIndex, ix.glyphSupplementIndex,
      ix.wikiBlueprintIndex, ix.wikiResearchIndex, ix.relicStateIndex, ix.wikiResourceIndex,
      ix.wikiPageAcquisitionIndex, ix.wikiAcquisitionStatusIndex, ix.exaltedWeaponIndex, ix.exportComponentIndex)
    const lines = flat(result.sources).map(row => String(row.text || ''))
    const text = lines.join(' | ')
    for (const pattern of patterns) assert.match(text, pattern, `${name}: ${text}`)
    assert.doesNotMatch(text, /Baro Ki'Teer/i)
    if (/^(Protea|Xaku)/.test(name)) {
      assert.ok(lines.some(line => /Teshin.*15 Steel Essence/i.test(line) && !/Debt-Bond/i.test(line)), text)
      assert.ok(lines.some(line => /Fortuna.*5 Debt-Bonds/i.test(line) && !/Steel Path|Steel Essence/i.test(line)), text)
      assert.doesNotMatch(text, /SHELTER DEBT-BOND/i)
    }
    if (name === 'Citrine in Action Glyph') assert.doesNotMatch(text, /not currently obtainable/i)
    if (name === 'Digital Extremes Glyph') assert.doesNotMatch(text, /Market/i)
  })
}
})

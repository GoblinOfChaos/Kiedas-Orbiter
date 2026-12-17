import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'
import { MISSING_ROUTES } from '../src/lib/missingRoutes/index.js'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

const squash = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

function rowsFor(path) {
  return info.getAcquisitionInfo(
    path, 'x', drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
    i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
    i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex, i.exportComponentIndex,
  ).sources
}

test('every saved missing route shows up in the app lookup for its item', () => {
  assert.ok(MISSING_ROUTES.size > 100, 'expected many saved routes, got ' + MISSING_ROUTES.size)
  const problems = []
  for (const [path, rows] of MISSING_ROUTES) {
    const shown = rowsFor(path).map((s) => String(s.text || ''))
    for (const row of rows) {
      const want = squash(row.text)
      if (!shown.some((text) => squash(text).includes(want))) problems.push(path.split('/').pop() + ': ' + row.text.slice(0, 70))
    }
  }
  assert.equal(problems.length, 0, problems.length + ' routes not shown; first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

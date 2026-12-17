// TASK-166: old Market prices must match the game's own blueprint prices; Garmr Core must not be a Market item;
// Kullervo's Hold must not be called a Market item.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

function texts(path, name) {
  const r = info.getAcquisitionInfo(
    path, name, drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
    i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
    i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex, i.exportComponentIndex,
  )
  return r.sources.map((s) => String(s.text || ''))
}

// The game says what the blueprint costs; the older table line must say the same.
const prices = [
  ['Caliban', '/Lotus/Powersuits/Pacifist/Pacifist', '50,000'],
  ['Lesion', '/Lotus/Weapons/Tenno/Melee/Swords/Tenno/Lesion/Lesion', '25,000'],
  ['Tipedo', '/Lotus/Weapons/Tenno/Melee/Staves/Tipedo/Tipedo', '20,000'],
]
for (const [name, path, price] of prices) {
  test(name + ' shows only the game blueprint price', () => {
    const t = texts(path, name)
    const market = t.flatMap((x) => [...x.matchAll(/Market(?: purchase)?[^.]*?\(?([\d,]{5,}) Credits/g)].map((m) => m[1]))
    assert.ok(market.length > 0, 'no Market price found in ' + JSON.stringify(t.slice(0, 4)))
    assert.deepEqual([...new Set(market)], [price], 'prices shown: ' + JSON.stringify(t.slice(0, 4)))
  })
}

test('Garmr Core is not a Market item', () => {
  const t = texts('/Lotus/Types/Recipes/ZanukaPetParts/ZanukaPetPartBodyBBlueprint', 'Garmr Core')
  assert.ok(!t.some((x) => /Purchasable from the Market/i.test(x)), JSON.stringify(t))
})

for (const p of ['/Lotus/Types/Keys/DuviriQuest/DuviriKullervoEventKey', '/Lotus/Types/Keys/DuviriQuest/DuviriKullervoEventKeyHard']) {
  test("Kullervo's Hold is not a Market item (" + p.split('/').pop() + ')', () => {
    const t = texts(p, "Kullervo's Hold")
    assert.ok(!t.some((x) => /Market/i.test(x)), JSON.stringify(t))
    assert.ok(t.some((x) => /Spiral/i.test(x)), JSON.stringify(t))
  })
}

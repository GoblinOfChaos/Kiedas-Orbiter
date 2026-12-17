import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

// TASK-122: the same bounty must not be listed twice (once as a game-data row "Orb Vallis (Level 10 - 30 Orb
// Vallis Bounty) - Venus - Rot B - Uncommon" and again as the wiki stage rows "Fortuna Bounty Lvl 10-30 Stage 1,
// B, 15x ..."). The wiki stage rows stay (stage, amount, contact) and take over the rarity and chance.

const { exportsBundle: data } = await loadRealHarness({ locale: 'en' })
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)
function rowsFor(path, name) {
  return info.getAcquisitionInfo(path, name, drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex, i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex, i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex, i.exaltedWeaponIndex, i.exportComponentIndex).sources
}

test('Thermal Sludge lists each bounty once, with rarity, amount and contact kept', () => {
  const rows = rowsFor('/Lotus/Types/Gameplay/Venus/Resources/CoolantItem', 'Thermal Sludge')
  // Game-data rows carry their place in `location`; wiki rows carry `text`.
  const texts = rows.map((row) => row.text || row.location || '')
  assert.equal(texts.filter((t) => /Orb Vallis \(Level .* Bounty\)/.test(t)).length, 0, 'game-data bounty rows still shown: ' + JSON.stringify(texts.slice(0, 6)))
  const stages = texts.filter((t) => /^Fortuna Bounty Lvl/.test(t))
  assert.equal(stages.length, 4, JSON.stringify(stages))
  for (const t of stages) {
    assert.match(t, /— Uncommon$/, t)
    assert.match(t, /talk to Eudico/, t)
    assert.match(t, /\b(?:5x|15x)\b/, t)
  }
  assert.ok(texts.some((t) => /Must complete The New War/.test(t)), 'Nokko requirement lost')
})

test('a game-data bounty row with no matching wiki stage stays (Scintillant keeps rows it cannot match)', () => {
  const rows = rowsFor('/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/EntratiWispItem', 'Scintillant')
  // Game-data rows carry their place in `location`; their display text is built later by the screen.
  const places = rows.map((row) => row.text || row.location || '')
  assert.ok(places.some((t) => /Cambion Drift \(Level .* Bounty\)/.test(t)), 'unmatched game-data bounty rows should remain: ' + JSON.stringify(places.slice(0, 5)))
})

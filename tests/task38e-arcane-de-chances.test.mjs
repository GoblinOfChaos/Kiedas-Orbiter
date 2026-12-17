import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR, canonicalPath } from '../scripts/lib/real-data-harness.mjs'

const results = []
const check = (name, fn) => test(name, () => {
  try { fn(); results.push({ name, result: 'pass' }) }
  catch (error) { results.push({ name, result: 'fail', error: error.message }); throw error }
  finally { fs.writeFileSync('tests/task38e-results.json', JSON.stringify(results, null, 2)) }
})
const read = (name) => JSON.parse(fs.readFileSync(path.join(process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR, 'export', name + '.json'), 'utf8'))
const rewards = read('ExportRewards')
const regions = read('ExportRegions')
const drops = read('DropsAll')
const dictionary = read('dict')
const { getArcaneSupplementRoutes } = await import('../src/lib/arcaneSupplementRoutes.js')
const { buildAllAcquisitionIndexes } = await import('../src/lib/acquisitionInfo.js')
const { buildItemAcquisition } = await import('../src/lib/acquisitionModel/buildItemAcquisition.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const { assembleAcquisitionDrawer } = await import('../src/lib/acquisitionDrawerContract.js')
const { exportsBundle: exportData } = await loadRealHarness({ locale: 'en' })
const ctx = { indexes: buildAllAcquisitionIndexes(exportData), exportData, dropIndex: buildDropIndex(exportData) }
const measured = JSON.parse(fs.readFileSync('tests/t38-comparison.json', 'utf8')).results
const prefix = '/Lotus/Types/Game/MissionDecks/'
function probability(deck, rotation, uniqueName) {
  const target = canonicalPath(uniqueName).replace(/NoCostCastChanceAbility[1-4]Listener$/, 'NoCostCastChanceOnCast')
  const row = rewards[deck]?.[rotation]?.find((r) => canonicalPath(r.type) === target)
  assert.ok(row, `Missing DE reward: ${deck} / ${target}`)
  return row.probability
}
function truth(route, row) {
  if (/Mirror Defense/.test(route.text)) {
    const deck = regions.SolNode450.rewardManifests.find((d) => d.endsWith('/LastWishRewards'))
    assert.ok(deck)
    return probability(deck, 2, row.uniqueName)
  }
  if (/Perita/.test(route.text)) {
    const values = ['SolNode250', 'SolNode251', 'SolNode252'].map((node) => {
      assert.equal(dictionary[regions[node].missionName], 'The Perita Rebellion')
      return probability(regions[node].rewardManifests[0], 2, row.uniqueName)
    })
    assert.ok(values.every((v) => v === values[0]))
    return values[0]
  }
  if (/Deepmines/.test(route.text)) {
    assert.equal(dictionary[regions.NokkoColony.name], 'Deepmines')
    const steel = /Steel Path/.test(route.text)
    const rotation = /Rotation B/.test(route.text) ? 1 : 2
    // All three normal and all three Steel Path bounty decks agree.
    const decks = ['A', 'B', 'C'].map((s) => prefix + 'NokkoColonyRewards/NokkoColonyRewards' + (steel ? (s === 'A' ? 'Steel' : 'Steel' + s) : s))
    const values = decks.map((deck) => probability(deck, rotation, row.uniqueName))
    assert.ok(values.every((v) => v === values[0]))
    return values[0]
  }
  // The regions link only the main Railjack deck, not its extra Arcane deck.
  // Use DE's explicitly named extra mission reward table for these sources.
  const place = route.text + ' (Extra)'
  const reward = drops.missionRewards.Uranus[place]?.rewards.find((r) => r.itemName === row.name)
  assert.ok(reward, `Missing DE drop: ${place} / ${row.name}`)
  return reward.chance / 100
}

for (const row of measured) {
  const supplements = getArcaneSupplementRoutes(row.uniqueName).filter((r) => Number.isFinite(r.chance))
  if (!supplements.length) continue
  check(`${row.name}: every added percentage matches the saved DE files`, () => {
    const routes = buildItemAcquisition(row.uniqueName, row.name, ctx).routes
    const problems = []
    for (const route of supplements) {
      const expected = truth(route, row)
      if (route.chance !== expected) problems.push(`${route.text}: ${route.chance} instead of ${expected}`)
      const visible = routes.filter((r) => r.text === route.text
        || (/Mirror Defense/.test(route.text) && /Tyana Pass/.test(r.text))
        || (/Perita/.test(route.text) && /Perita/.test(r.text))
        || (/Deepmines/.test(route.text) && /Nokko: Critter Liberation/.test(r.text)
          && /Steel Path/.test(route.text) === /Steel Path/.test(r.text)
          && r.rotation === route.text.match(/Rotation ([BC])/)?.[1]))
      if (!visible.length || visible.some((r) => r.chance !== expected)) problems.push(`${route.text}: displayed percentage differs`)
    }
    assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
  })
}

for (const name of ['Arcane Steadfast', 'Arcane Double Back', 'Secondary Encumber']) {
  check(`${name}: one Tyana Pass rotation C line uses the export rather than the drop table`, () => {
    const row = measured.find((r) => r.name === name && !/Listener/.test(r.uniqueName))
    const expected = probability(regions.SolNode450.rewardManifests[0], 2, row.uniqueName)
    const routes = buildItemAcquisition(row.uniqueName, row.name, ctx).routes
    const drawer = assembleAcquisitionDrawer({ uniqueName: row.uniqueName, displayName: row.name, info: { sources: routes } }, { exportData })
    for (const list of [routes, drawer.displaySources]) {
      const matching = list.filter((r) => /Tyana Pass|Mirror Defense/.test(r.text || '') && (r.rotation === 'C' || /Rotation C/.test(r.text || '')))
      assert.equal(matching.length, 1, 'first 5: ' + JSON.stringify(matching.slice(0, 5)))
      assert.equal(matching[0].chance, expected)
    }
  })
}

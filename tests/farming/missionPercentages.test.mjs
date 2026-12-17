import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'
import { convertDeDropTables, parseDePlace } from '../../src/lib/deDropTables/convert.js'
import { buildDropIndex } from '../../src/lib/dropsParser.js'
import { prepareAcquisitionSources } from '../../src/lib/relicSources.js'

// Load after the real-data helper has installed its hidden-app substitutes.
const { buildItemAcquisition, buildAllAcquisitionIndexes } = await import('../../src/lib/acquisitionModel/buildItemAcquisition.js')
const { getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
const snapshot = JSON.parse(fs.readFileSync(new URL('../../docs/agent-context/briefs-2026-10-03/data/DropTables.parsed.json', import.meta.url), 'utf8'))

test('saved official mission percentages reach acquisition routes and drawer rows unchanged', async () => {
  assert.equal(snapshot.sourceUrl, 'https://www.warframe.com/droptables')
  const { exportsBundle } = await loadRealHarness({ locale: 'en' })
  const dropIndex = buildDropIndex({ ...exportsBundle, DropsAll: convertDeDropTables(snapshot) })
  const ctx = { ...buildAllAcquisitionIndexes(exportsBundle), dropIndex, exportData: exportsBundle }
  const checks = [
    ['Serration', '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod'],
    ['Vitality', '/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod'],
    ['Narin Chassis Blueprint', '/Lotus/Types/Recipes/WarframeRecipes/NarinChassisBlueprint'],
  ]
  const missing = []
  for (const [name, uniqueName] of checks) {
    const expected = snapshot.sections.missionRewards.filter((row) => row.item === name)
    assert.ok(expected.length > 0, `${name}: no official mission records`)
    const info = getAcquisitionInfo(uniqueName, name, dropIndex, {})
    const model = buildItemAcquisition(uniqueName, name, { ...ctx, getAcquisitionInfo: () => info })
    const flatten = (rows) => rows.flatMap((row) => row.sources ? flatten(row.sources) : [row])
    const drawerRows = flatten(prepareAcquisitionSources(info.sources))
    for (const row of expected) {
      const place = parseDePlace(row.place)
      const rotation = row.rotation?.replace(/^Rotation\s+/i, '') || 'A'
      const samePlace = (source) => source.type === 'mission' && (!source.region || source.region === place.planet)
        && source.nodeName === place.node && (source.rotation || 'A') === rotation
      const sameChance = (source) => typeof source.chance === 'number' && Math.abs(source.chance - row.chance) < 1e-12
      assert.ok(dropIndex[uniqueName]?.some((source) => samePlace(source) && source.chance === row.chance), `${name}: official record absent from input: ${row.place}`)
      for (const [stage, rows] of [['acquisition', info.sources], ['drawer', drawerRows]]) {
        if (!rows.some((source) => samePlace(source) && sameChance(source))) {
          missing.push(`${name}: ${row.place}, ${rotation}, ${row.chance * 100}% (${stage})`)
        }
      }
    }
    for (const route of model.routes.filter((row) => row.type === 'mission')) {
      assert.ok(info.sources.some((source) => source.nodeName === route.nodeName && source.rotation === route.rotation && source.chance === route.chance))
    }
    console.log(`${name}: checked ${expected.length} saved official mission chances`)
  }
  assert.deepEqual(missing, [], `Lost official mission chances (${missing.length}): ${missing.slice(0, 6).join('; ')}`)
})

test('mixed sources keep mission chances, omit relic chances, and never invent unknown chances', () => {
  const mission = { type: 'mission', nodeName: 'Test Node', chance: 0.25, state: 'test metadata' }
  const unknown = { type: 'mission', nodeName: 'Unknown Chance Node' }
  const relic = { type: 'relic', relicName: 'Lith A1', rarity: 'RARE', chance: 0.02, state: 'Intact', __relicSignature: 'internal' }
  const original = structuredClone([mission, unknown, relic])
  const result = getAcquisitionInfo('/test/mission-percentages', 'Test Mission Percentages', {
    '/test/mission-percentages': [mission, unknown, relic],
  }, {})
  assert.equal(result.sources.find((row) => row.nodeName === mission.nodeName)?.chance, mission.chance)
  const unknownRow = result.sources.find((row) => row.nodeName === unknown.nodeName)
  assert.ok(unknownRow)
  assert.equal(unknownRow.chance, undefined)
  const relicRow = result.sources.find((row) => row.type === 'relic')
  assert.ok(relicRow)
  assert.equal(relicRow.chance, undefined)
  assert.equal(relicRow.state, undefined)
  assert.equal(relicRow.__relicSignature, undefined)
  assert.deepEqual([mission, unknown, relic], original)
})

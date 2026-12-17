// TASK-81 check: proves the drawer label fix - sourceLabel (src/lib/sourceLabel.js)
// now reads node/nodeName/location fields (previously ignored, which produced rows called "Mission").
// This test FAILS if those fields are ignored again.
import test from 'node:test'
import assert from 'node:assert/strict'
import { sourceLabel } from '../../src/lib/sourceLabel.js'

test('node field is used as label when present', () => {
  // If node is present, it should be used as the primary label
  const result = sourceLabel({ node: 'Kala, Earth', missionType: 'MT_DEFENSE' })
  assert.ok(result.includes('Kala, Earth'), `Expected label to include node, got: "${result}"`)
  assert.notEqual(result, 'Mission', 'Should not be "Mission"')
  assert.notEqual(result, '', 'Should not be empty')
})

test('nodeName field is used as label when present', () => {
  const result = sourceLabel({ nodeName: 'Hydron, Sedna' })
  assert.ok(result.includes('Hydron, Sedna'), `Expected label to include nodeName, got: "${result}"`)
  assert.notEqual(result, 'Mission', 'Should not be "Mission"')
})

test('location field is used as label when present', () => {
  const result = sourceLabel({ location: 'Draco, Ceres' })
  assert.ok(result.includes('Draco, Ceres'), `Expected label to include location, got: "${result}"`)
  assert.notEqual(result, 'Mission', 'Should not be "Mission"')
})

test('node takes precedence over missionType', () => {
  // If both node and missionType are present, node should be used
  const result = sourceLabel({ node: 'Kala, Earth', missionType: 'MT_MISSION' })
  assert.ok(result.includes('Kala, Earth'), `Expected node to be used, got: "${result}"`)
  assert.notEqual(result, 'Mission', 'node should override missionType')
})

test('MT_* mission types are converted to readable names', () => {
  assert.equal(sourceLabel({ missionType: 'MT_DEFENSE' }), 'Defense')
  assert.equal(sourceLabel({ missionType: 'MT_SURVIVAL' }), 'Survival')
  assert.equal(sourceLabel({ missionType: 'MT_PVP' }), 'Conclave')
  // These should NOT appear as raw MT_* codes
  assert.ok(!/^MT_/.test(sourceLabel({ missionType: 'MT_DEFENSE' })))
})

test('empty object returns empty string', () => {
  assert.equal(sourceLabel({}), '')
})

test('null/undefined returns empty string', () => {
  assert.equal(sourceLabel(null), '')
  assert.equal(sourceLabel(undefined), '')
})

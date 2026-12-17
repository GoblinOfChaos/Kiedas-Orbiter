import test from 'node:test'
import assert from 'node:assert/strict'
import { parseWorldstate } from '../src/lib/worldstateParser.js'

const opts = { dict: {}, suppDict: {}, ERg: {}, EC: {}, EI: {}, nameToImage: {}, uniqueNameToName: {}, ES: {}, ExportKeys: {}, ExportRecipes: {} }

test('Cetus night ends exactly when the official bounty timer ends', () => {
  const end = Date.now() + 20 * 60 * 1000 // night ends in 20 minutes
  const raw = { SyndicateMissions: [{ Tag: 'CetusSyndicate', Expiry: { $date: { $numberLong: String(end) } } }] }
  const ws = parseWorldstate(raw, opts)
  assert.equal(ws.cetusCycle.state, 'Night')
  assert.ok(Math.abs(ws.cetusCycle.expiry.getTime() - end) < 2000)
  assert.equal(ws.cambionCycle.state, 'Vome')
})

test('Cetus day end is 50 minutes before the bounty timer when it is day', () => {
  const end = Date.now() + 120 * 60 * 1000 // 70 min of day left, then 50 min night
  const raw = { SyndicateMissions: [{ Tag: 'CetusSyndicate', Expiry: { $date: { $numberLong: String(end) } } }] }
  const ws = parseWorldstate(raw, opts)
  assert.equal(ws.cetusCycle.state, 'Day')
  assert.ok(Math.abs(ws.cetusCycle.expiry.getTime() - (end - 50 * 60 * 1000)) < 2000)
})

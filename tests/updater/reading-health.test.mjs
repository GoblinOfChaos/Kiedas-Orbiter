import test from 'node:test'
import assert from 'node:assert/strict'
import { readingHealth, trackGameStart } from '../../src/lib/readingHealth.js'
import { activeNotices } from '../../src/lib/remoteNotices.js'

const base = { gameRunning: true, gameVersion: '45.0.3', lastGoodVersion: '45.0.3', signInFound: false, secondsSinceStart: 400 }

test('nothing is judged while the game is closed, or while the sign-in is found', () => {
  assert.deepEqual(readingHealth({ ...base, gameRunning: false }), { status: 'ok', banner: null, keepLastGood: false })
  assert.equal(readingHealth({ ...base, signInFound: true }).status, 'ok')
})

test('the first minutes after the game starts are only "checking", never a warning', () => {
  const r = readingHealth({ ...base, secondsSinceStart: 60 })
  assert.equal(r.status, 'checking')
  assert.equal(r.banner, null)
})

test('sign-in not found after a game patch names the patch and keeps the last good inventory', () => {
  const r = readingHealth({ ...base, gameVersion: '45.1.0' })
  assert.equal(r.status, 'broken')
  assert.equal(r.keepLastGood, true)
  assert.deepEqual(r.banner, { key: 'reading.broken_after_patch', params: { version: '45.1.0' } })
})

test('sign-in not found on a version that worked before gets the general warning', () => {
  const r = readingHealth(base)
  assert.equal(r.status, 'broken')
  assert.deepEqual(r.banner, { key: 'reading.sign_in_not_found', params: {} })
})

test('an unknown game version is treated as the general case, not a patch', () => {
  const r = readingHealth({ ...base, gameVersion: null })
  assert.equal(r.banner.key, 'reading.sign_in_not_found')
})

const notice = (o) => ({ id: 'n1', text: 'Inventory reading is broken since patch 45.1.0; a fix is coming.', from: '2026-12-17T00:00:00Z', until: '2026-12-20T00:00:00Z', ...o })

test('a remote notice shows only inside its dates, for its game version and app builds', () => {
  const at = (d, extra = {}) => activeNotices([notice(extra)], { now: new Date(d), gameVersion: '45.1.0', appBuild: 300 })
  assert.equal(at('2026-12-18T00:00:00Z').length, 1)
  assert.equal(at('2026-12-16T00:00:00Z').length, 0, 'not yet')
  assert.equal(at('2026-12-21T00:00:00Z').length, 0, 'expired')
  assert.equal(at('2026-12-18T00:00:00Z', { gameVersion: '45.0.0' }).length, 0, 'other game version')
  assert.equal(at('2026-12-18T00:00:00Z', { maxBuild: 299 }).length, 0, 'fixed in a newer app build')
  assert.equal(at('2026-12-18T00:00:00Z', { minBuild: 301 }).length, 0)
})

test('bad notice data is ignored, never thrown', () => {
  assert.deepEqual(activeNotices(null, { now: new Date() }), [])
  assert.deepEqual(activeNotices([{ id: 'x' }, 7, null], { now: new Date() }), [])
})

test('the game start time is first seen when it starts running and forgotten when it stops', () => {
  assert.equal(trackGameStart(null, false, 1000), null)
  assert.equal(trackGameStart(null, true, 1000), 1000)
  assert.equal(trackGameStart(1000, true, 99999), 1000, 'kept while it keeps running')
  assert.equal(trackGameStart(1000, false, 5000), null, 'reset when the game closes')
})

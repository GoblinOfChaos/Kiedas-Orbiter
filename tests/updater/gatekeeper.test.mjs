import test from 'node:test'
import assert from 'node:assert/strict'
import { gate, bundleFingerprint } from '../../scripts/updater/gatekeeper.mjs'

const ids = (n, p = '/Lotus/I/') => Array.from({ length: n }, (_, i) => p + i)
const entry = (uniqueName, place = 'warframes') => ({ uniqueName, name: uniqueName, place })
const bundle = (n) => ({ entries: ids(n).map((i) => entry(i)) })

test('a normal new build passes and carries a fingerprint', () => {
  const r = gate({ previousIds: ids(1000), next: bundle(1010), unreadFiles: [], hiddenKeys: new Set() })
  assert.equal(r.ok, true)
  assert.deepEqual(r.reasons, [])
})

test('a build that lost a large part of the entries is thrown away', () => {
  const r = gate({ previousIds: ids(1000), next: bundle(600), unreadFiles: [], hiddenKeys: new Set() })
  assert.equal(r.ok, false)
  assert.match(r.reasons.join(' '), /400 entries disappeared/)
})

test('a few removals by the game makers are allowed', () => {
  const r = gate({ previousIds: ids(1000), next: bundle(990), unreadFiles: [], hiddenKeys: new Set() })
  assert.equal(r.ok, true)
})

test('an official file that could not be read, an empty build, an entry with no place, or a hidden item shown all fail', () => {
  assert.equal(gate({ previousIds: ids(10), next: bundle(10), unreadFiles: ['ExportWeapons_en.json'], hiddenKeys: new Set() }).ok, false)
  assert.equal(gate({ previousIds: ids(10), next: { entries: [] }, unreadFiles: [], hiddenKeys: new Set() }).ok, false)
  const noPlace = { entries: [...bundle(9).entries, { uniqueName: '/Lotus/X', name: 'X' }] }
  assert.match(gate({ previousIds: ids(10), next: noPlace, unreadFiles: [], hiddenKeys: new Set() }).reasons.join(' '), /no place/)
  const shown = { entries: [entry('/Lotus/Hidden/One', 'mods'), ...bundle(9).entries] }
  assert.match(gate({ previousIds: ids(10), next: shown, unreadFiles: [], hiddenKeys: new Set(['/lotus/hidden/one']) }).reasons.join(' '), /hidden-on-purpose/)
})

test('the first build has nothing to compare with and passes if it is sound', () => {
  assert.equal(gate({ previousIds: null, next: bundle(50), unreadFiles: [], hiddenKeys: new Set() }).ok, true)
})

test('the fingerprint depends on the content only', () => {
  assert.equal(bundleFingerprint(bundle(5)), bundleFingerprint(JSON.parse(JSON.stringify(bundle(5)))))
  assert.notEqual(bundleFingerprint(bundle(5)), bundleFingerprint(bundle(6)))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { makeFeed, feedChanged } from '../../scripts/updater/feed.mjs'

const groups = [{ folder: '/Lotus/Types/X', count: 1, items: [{ uniqueName: '/Lotus/Types/X/A', name: 'A', category: 'ExportMisc' }] }]

test('feed file is deterministic and its note describes the file exactly', () => {
  const a = makeFeed({ total: 1, groups }, '2026-12-17T10:00:00Z')
  const b = makeFeed({ total: 1, groups }, '2026-12-17T13:00:00Z')
  assert.equal(a.fileText, b.fileText)
  assert.equal(a.latest.sha256, createHash('sha256').update(a.fileText).digest('hex'))
  assert.equal(a.latest.bytes, Buffer.byteLength(a.fileText))
  assert.equal(a.latest.version, a.latest.sha256.slice(0, 12))
  assert.equal(a.latest.total, 1)
  assert.equal(a.latest.builtAt, '2026-12-17T10:00:00Z')
})

test('a change in the groups changes the version; only the build time does not', () => {
  const a = makeFeed({ total: 1, groups }, 't1')
  const more = [...groups, { folder: '/Lotus/Types/Y', count: 1, items: [{ uniqueName: '/Lotus/Types/Y/B', name: 'B', category: 'ExportMisc' }] }]
  assert.notEqual(makeFeed({ total: 2, groups: more }, 't1').latest.version, a.latest.version)
  assert.equal(feedChanged(a.latest, a.latest.sha256), false)
  assert.equal(feedChanged(a.latest, 'other'), true)
  assert.equal(feedChanged(a.latest, null), true)
})

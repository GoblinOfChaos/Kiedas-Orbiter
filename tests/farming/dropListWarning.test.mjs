import test from 'node:test'
import assert from 'node:assert/strict'
import { dropListWarning } from '../../src/lib/deDropTables/dropListWarning.js'

const now = Date.parse('2026-12-16T12:00:00Z')

test('a fresh, fully read official drop list gives no warning', () => {
  assert.equal(dropListWarning({ fetchedAt: '2026-12-16T02:00:00Z', unreadSections: [] }, now), null)
})

test('an official drop list more than 2 days old warns with its date', () => {
  assert.deepEqual(dropListWarning({ fetchedAt: '2026-12-07T23:09:25Z', unreadSections: [] }, now), { kind: 'stale', since: '2026-12-07' })
  assert.equal(dropListWarning({ fetchedAt: '2026-12-14T13:00:00Z' }, now), null)
})

test('a part of the official page the app cannot read is named', () => {
  assert.deepEqual(
    dropListWarning({ fetchedAt: '2026-12-16T02:00:00Z', unreadSections: [{ section: 'oddThing', reason: 'unknown kind of section' }] }, now),
    { kind: 'unread', sections: ['oddThing'] },
  )
})

test('no official copy, or one without a date, gives no warning (the fan list is then the drop list)', () => {
  assert.equal(dropListWarning(null, now), null)
  assert.equal(dropListWarning({}, now), null)
})

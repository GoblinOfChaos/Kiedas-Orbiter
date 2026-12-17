import test from 'node:test'
import assert from 'node:assert/strict'
import { pickUnsortedFile, unsortedItemsFrom } from '../../src/lib/unsortedFeedPick.js'

const file = (names) => ({ total: names.length, groups: [{ folder: '/lotus/types/x', count: names.length, items: names.map((n) => ({ uniqueName: '/Lotus/Types/X/' + n, name: n })) }] })
const packed = { builtAt: '2026-12-17T00:00:00Z', ...file(['Old']) }

test('the delivered file is used when it is at least as new as the packed one', () => {
  const live = file(['New'])
  assert.equal(pickUnsortedFile({ live, status: { delivered: true, builtAt: '2026-12-17T10:00:00Z' }, packed }), live)
  assert.equal(pickUnsortedFile({ live, status: { delivered: true, builtAt: '2026-12-17T00:00:00Z' }, packed }), live)
})

test('the packed file is used when nothing was delivered, the delivered one is unreadable, or the packed one is newer', () => {
  assert.equal(pickUnsortedFile({ live: null, status: null, packed }), packed)
  assert.equal(pickUnsortedFile({ live: { total: 1 }, status: { delivered: true, builtAt: '2026-12-17T10:00:00Z' }, packed }), packed)
  assert.equal(pickUnsortedFile({ live: file(['New']), status: { delivered: true, builtAt: '2026-12-01T00:00:00Z' }, packed }), packed)
})

test('items are flattened the way the tab expects', () => {
  const items = unsortedItemsFrom(file(['A', 'B']))
  assert.deepEqual(items.map((i) => i.name), ['A', 'B'])
  assert.equal(items[0].unique_name, '/Lotus/Types/X/A')
  assert.equal(items[0].category, 'x')
  assert.deepEqual(unsortedItemsFrom(null), [])
})

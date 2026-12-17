import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('best relics list ranks by needed parts covered first, then copies owned', () => {
  const src = readFileSync(new URL('../src/screens/RelicPlanner.jsx', import.meta.url), 'utf8')
  assert.ok(src.includes('(b.matches.length - a.matches.length) || (b.ownedCount - a.ownedCount)'))
  const sort = (a, b) => (b.matches.length - a.matches.length) || (b.ownedCount - a.ownedCount)
  const list = [{ n: 'A', ownedCount: 5, matches: [1] }, { n: 'B', ownedCount: 1, matches: [1, 2, 3] }, { n: 'C', ownedCount: 3, matches: [1, 2, 3] }]
  assert.deepEqual(list.sort(sort).map(r => r.n), ['C', 'B', 'A'])
})

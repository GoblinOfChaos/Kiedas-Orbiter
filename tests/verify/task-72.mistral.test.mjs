// TASK-72 check: proves the Prime Sets scroll optimization (commit 4e03d185) is in place:
// PrimeSetCard is exported wrapped in React memo, and per-part drop sources are cached
// per drop-index object (WeakMap in src/lib/primeSetParts.js), so scrolling does not
// re-sort the same part sources on every frame. FAILS if memo or the cache is removed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { getCachedPrimeSetPartSources } from '../../src/lib/primeSetParts.js'

const read = (p) => fs.readFileSync(path.resolve(p), 'utf8')

test('PrimeSetCard is exported wrapped in memo', () => {
  const src = read('src/components/PrimeSetCard.jsx')
  assert.ok(src.includes("import { memo } from 'react'"))
  assert.match(src, /export default memo\(PrimeSetCard\)/)
})

test('primeSetParts keeps a per-drop-index cache (WeakMap keyed by dropIndex)', () => {
  const src = read('src/lib/primeSetParts.js')
  assert.ok(src.includes('new WeakMap()'), 'cache root must be a WeakMap (no leak across drop indexes)')
  assert.ok(src.includes('cache.has(key)') && src.includes('cache.set(key, sources)'), 'cache lookup/store present')
})

test('functional: repeated calls with the same drop index return the identical cached array (no re-sort while scrolling)', () => {
  const dropIndex = {
    '/Lotus/Types/Recipes/WarframeRecipes/BrawlerBlueprint': [
      { type: 'relic', relicName: 'Axi A10', chance: 0.02 },
      { type: 'relic', relicName: 'Meso D1', chance: 0.10 },
      { type: 'relic', relicName: 'Axi A10', chance: 0.02 }, // duplicate must be deduped
      { type: 'enemy', enemyName: 'Jackal', chance: 0.05 },
    ],
  }
  const part = { unique_name: '/Lotus/Types/Recipes/WarframeRecipes/BrawlerBlueprint', name: 'Atlas Blueprint' }
  const first = getCachedPrimeSetPartSources(part, dropIndex)
  const second = getCachedPrimeSetPartSources(part, dropIndex)
  assert.equal(first, second, 'second call must return the SAME array reference (cache hit, no re-sort)')
  assert.equal(first.length, 3, 'duplicate relic source must be deduped')
  assert.equal(first[0].relicName, 'Meso D1', 'sorted by chance descending')
  // 10k repeated calls (simulating scroll frames) all return the cached reference instantly
  const start = performance.now()
  for (let i = 0; i < 10000; i++) assert.equal(getCachedPrimeSetPartSources(part, dropIndex), first)
  const ms = performance.now() - start
  console.log('[task-72] 10k cached calls in', ms.toFixed(1), 'ms')
  assert.ok(ms < 500, 'cached calls must be cheap, took ' + ms + ' ms')
})

test('functional: a different drop index object recomputes (cache is keyed correctly)', () => {
  const other = { '/Lotus/Types/Recipes/WarframeRecipes/BrawlerBlueprint': [{ type: 'enemy', enemyName: 'Alad V', chance: 1 }] }
  const part = { unique_name: '/Lotus/Types/Recipes/WarframeRecipes/BrawlerBlueprint', name: 'Atlas Blueprint' }
  const a = getCachedPrimeSetPartSources(part, { x: 1 })
  const b = getCachedPrimeSetPartSources(part, other)
  assert.notEqual(a, b)
  assert.equal(b[0].enemyName, 'Alad V')
})

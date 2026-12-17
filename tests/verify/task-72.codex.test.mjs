import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'
import { getCachedPrimeSetPartSources } from '../../src/lib/primeSetParts.js'
import { sortSourcesByChanceInRotations } from '../../src/lib/chanceSort.js'

const root = new URL('../../', import.meta.url)
const card = fs.readFileSync(new URL('src/components/PrimeSetCard.jsx', root), 'utf8')
const helper = fs.readFileSync(new URL('src/lib/primeSetParts.js', root), 'utf8')
const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex')

// This is a source connection check, not a measurement of card redraws.
function checkCard(source) {
  assert.match(source, /import\s*\{\s*memo\s*\}\s*from\s*['"]react['"]/)
  assert.match(source, /export\s+default\s+memo\(PrimeSetCard\)/)
  assert.match(source, /import\s*\{\s*getCachedPrimeSetPartSources\s*\}\s*from\s*['"]\.\.\/lib\/primeSetParts['"]/)
  assert.match(source, /const\s+partSources\s*=\s*getCachedPrimeSetPartSources\(part,\s*dropIndex\)/)
}

test('TASK-72: cards keep both existing work-saving connections', (t) => {
  checkCard(card)
  for (const changed of [
    card.replace('export default memo(PrimeSetCard)', 'export default PrimeSetCard'),
    card.replace('getCachedPrimeSetPartSources(part, dropIndex)', '[]'),
  ]) {
    assert.notEqual(changed, card, 'The negative control must actually remove a connection')
    assert.throws(() => checkCard(changed), assert.AssertionError)
  }
  t.diagnostic('Card reuse wrapper and cached lookup connection checked; removing either fails. Actual redraw counts are not measured.')
})

const partKey = (part) => part.unique_name
  ? part.unique_name.replace('/StoreItems/', '/')
  : 'display:' + (part.name || '').toLowerCase().trim()

function rawSources(part, index) {
  const name = part.unique_name?.replace('/StoreItems/', '/') || ''
  return index[name] || index[name.replace(/Component$/i, 'Blueprint')]
    || index['display:' + (part.name || '').toLowerCase().trim()] || []
}

function expectedSources(raw) {
  const seen = new Set()
  return sortSourcesByChanceInRotations(raw).filter((source) => {
    const key = source.type === 'relic' ? 'r:' + (source.relicName || source.relicManifest)
      : source.type === 'enemy' ? 'e:' + source.enemyName : 'o:' + source.type
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function checkRepeatedLookups(lookup, parts, index) {
  let sorts = 0
  const sorter = (sources) => {
    sorts += 1
    return sortSourcesByChanceInRotations(sources)
  }
  const first = new Map()
  const keys = new Set(parts.map(partKey))
  let nonempty = 0
  for (const part of parts) {
    const result = lookup(part, index, sorter)
    assert.deepEqual(result, expectedSources(rawSources(part, index)), part.name)
    const key = partKey(part)
    if (first.has(key)) assert.strictEqual(result, first.get(key), 'Shared parts must reuse the same list')
    else first.set(key, result)
    if (result.length) nonempty += 1
  }
  assert.ok(nonempty > 0, 'Real Prime parts must have actual drop sources, not only empty results')
  assert.equal(sorts, keys.size, 'First visit must sort once per distinct part')
  // Bounded simulated lookups in both catalog orders, not real scrolling.
  for (let pass = 0; pass < 5; pass += 1) {
    for (const order of [parts, [...parts].reverse()]) {
      for (const part of order) {
        assert.strictEqual(lookup({ ...part }, index, sorter), first.get(partKey(part)),
          'Revisiting a part must reuse its list even when the part object is recreated')
      }
    }
  }
  assert.equal(sorts, keys.size, 'Revisits in either order must perform zero additional sorts')

  // Fresh drop data must have its own results, even for identical part names.
  const refreshedIndex = { ...index }
  const refreshed = new Map()
  for (const part of parts) {
    const result = lookup(part, refreshedIndex, sorter)
    const key = partKey(part)
    assert.deepEqual(result, first.get(key), 'Equivalent refreshed data must keep the same sources')
    assert.notStrictEqual(result, first.get(key), 'A new drop index must not reuse the old index cache')
    if (refreshed.has(key)) assert.strictEqual(result, refreshed.get(key))
    else refreshed.set(key, result)
  }
  assert.equal(sorts, keys.size * 2, 'A fresh drop index must sort each distinct part once')
  return { parts: parts.length, distinctParts: keys.size, partsWithSources: nonempty,
    simulatedRevisits: parts.length * 10, additionalSortsOnRevisits: 0, totalSortsAcrossTwoIndexes: sorts }
}

test('TASK-72: real saved Prime parts reuse sorted sources on repeated visits', async (t) => {
  const dataDir = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data'
  const inventoryPath = path.join(dataDir, 'user/inventory.json')
  const inventoryBytes = fs.readFileSync(inventoryPath)
  const harness = await loadRealHarness({
    dataDir, locale: 'en', assetData: path.join(dataDir, 'assets/data'),
    wfcd: path.join(dataDir, 'assets/wfcd/wfcd-combined.json'),
  })
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const parsed = parseInventory(JSON.parse(inventoryBytes), harness.exportsBundle, harness.dict, 'en', null)
  const sets = Object.values(parsed.primeSets || {})
  const parts = sets.flatMap((set) => set.parts || [])
  assert.ok(sets.length > 0 && parts.length > 0, 'Saved exports and inventory must produce a real Prime catalog')
  const index = buildDropIndex(harness.exportsBundle)
  const beforeIndex = fingerprint(JSON.stringify(index))
  const result = checkRepeatedLookups(getCachedPrimeSetPartSources, parts, index)

  // Remove only the cache-hit shortcut in an in-memory copy of the actual helper.
  // This demonstrates sensitivity without editing any app file or running a build.
  const noCache = helper.replace('if (cache.has(key)) return cache.get(key)', '')
  assert.notEqual(noCache, helper, 'Negative control must remove the cache-hit shortcut')
  const isolated = noCache.replace("'./chanceSort.js'", JSON.stringify(new URL('src/lib/chanceSort.js', root).href))
  const broken = await import('data:text/javascript;base64,' + Buffer.from(isolated).toString('base64'))
  assert.throws(() => checkRepeatedLookups(broken.getCachedPrimeSetPartSources, parts, index),
    assert.AssertionError, 'The same check must reject removal of list reuse')
  assert.equal(fingerprint(JSON.stringify(index)), beforeIndex, 'Lookups must not change the shared drop index')
  assert.equal(fingerprint(fs.readFileSync(inventoryPath)), fingerprint(inventoryBytes),
    'Saved inventory must remain unchanged during the check')
  t.diagnostic(JSON.stringify({ dataDir, sets: sets.length, ...result, cacheRemovalRejected: true }))
  t.diagnostic('TASK-72 COMPLETE: source reuse checked with real saved data; picture loading, actual scrolling speed, card redraw counts and long-term memory growth are NOT PROVEN.')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const exportDir = path.join(DEFAULT_DATA_DIR, 'export')
const haveRealData = fs.existsSync(exportDir)

// TASK-100: the Relics screen's next click took ~9 s because the relic
// indexes were rebuilt whenever exportData's object identity changed.
// MonitoringContext replaces exportData with a shallow copy on every
// VaultTrader refresh (`{ ...prev, VaultTrader }`), and the old WeakMap
// caches keyed on the whole exportData object missed on every copy. The
// caches must key on the stable sub-tables, so a shallow copy must return
// the identical cached array (same reference, no rebuild).

test('relic catalog and reward pool caches survive a shallow exportData copy', { skip: !haveRealData }, async () => {
  const { exportsBundle, repo } = await loadRealHarness({ locale: 'en' })
  const { getRelicCatalog, getAllRelicRewards } = await import(path.join(repo, 'src/lib/relicParser.js'))

  const catalogBefore = getRelicCatalog(exportsBundle, 'en')
  const poolBefore = getAllRelicRewards(exportsBundle, 'en')
  assert.ok(catalogBefore.length > 0)
  assert.ok(poolBefore.length > 0)

  // Same object identity as the runtime's `{ ...prev, VaultTrader: ... }` spread
  const copiedExports = { ...exportsBundle, VaultTrader: { some: 'new-data' } }
  assert.notEqual(copiedExports, exportsBundle)

  const t0 = performance.now()
  const catalogAfter = getRelicCatalog(copiedExports, 'en')
  const poolAfter = getAllRelicRewards(copiedExports, 'en')
  const elapsed = performance.now() - t0

  assert.equal(catalogAfter, catalogBefore, 'catalog must be the cached array, not a rebuild')
  assert.equal(poolAfter, poolBefore, 'reward pool must be the cached array, not a rebuild')
  assert.ok(elapsed < 50, `cache hit must be immediate, took ${elapsed.toFixed(1)} ms`)

  // and the original object still hits its own cache afterwards
  assert.equal(getRelicCatalog(exportsBundle, 'en'), catalogBefore)
  assert.equal(getAllRelicRewards(exportsBundle, 'en'), poolBefore)
})

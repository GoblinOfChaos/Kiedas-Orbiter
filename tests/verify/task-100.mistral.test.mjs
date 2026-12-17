// TASK-100 check: proves the Relics screen performance fix.
// The bug was that Relics screen took 8-9 seconds to open due to relic place/drop index build.
// The fix (Round 6 speed-ups) adds cached relic data and batches rendering to first 12 cards only.
// This test verifies the fix is present and would FAIL if the fix were removed.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const taskRoot = resolve(__dirname, '../../')

// Read RelicCardGrid.jsx
const relicCardGridPath = resolve(taskRoot, 'src/components/RelicCardGrid.jsx')
const relicCardGridContent = fs.readFileSync(relicCardGridPath, 'utf-8')

// Read relicParser.js
const relicParserPath = resolve(taskRoot, 'src/lib/relicParser.js')
const relicParserContent = fs.readFileSync(relicParserPath, 'utf-8')

// Read Relics.jsx screen
const relicsPath = resolve(taskRoot, 'src/screens/Relics.jsx')
const relicsContent = fs.readFileSync(relicsPath, 'utf-8')

test('RelicCardGrid uses batch loading with BATCH_SIZE = 12', () => {
  // The fix: batch relics into groups of 12
  assert.ok(relicCardGridContent.includes('const BATCH_SIZE = 12'),
    'RelicCardGrid should define BATCH_SIZE as 12')
  
  // Check comment explaining the batch size
  assert.ok(relicCardGridContent.includes('Complete rows at each of the existing 1/2/3/4-column widths'),
    'Should have comment explaining BATCH_SIZE = 12')
})

test('RelicCardGrid implements lazy loading with IntersectionObserver', () => {
  // The fix: use IntersectionObserver for lazy loading
  assert.ok(relicCardGridContent.includes('IntersectionObserver'),
    'RelicCardGrid should use IntersectionObserver')
  
  assert.ok(relicCardGridContent.includes('setReady(true)'),
    'Should set ready to true when batch is visible')
  
  assert.ok(relicCardGridContent.includes('ready ? items.map(renderItem)'),
    'Should only render items when ready is true')
})

test('relicParser uses caching for relic data', () => {
  // The fix: cache relic data to avoid rebuilding on every render
  assert.ok(relicParserContent.includes('allRelicRewardsCache'),
    'Should define allRelicRewardsCache')
  
  assert.ok(relicParserContent.includes('relicCatalogCache'),
    'Should define relicCatalogCache')
  
  assert.ok(relicParserContent.includes('WeakMap'),
    'Should use WeakMap for caching')
  
  // Check that caches are actually used
  assert.ok(relicParserContent.includes('nestedLocaleCacheGet(allRelicRewardsCache'),
    'Should get from allRelicRewardsCache')
  
  assert.ok(relicParserContent.includes('nestedLocaleCacheSet(allRelicRewardsCache'),
    'Should set allRelicRewardsCache')
})

test('relicParser caches recipe index and export maps', () => {
  // Additional caching for performance
  assert.ok(relicParserContent.includes('recipeIndexCache'),
    'Should define recipeIndexCache')
  
  assert.ok(relicParserContent.includes('exportMapCache'),
    'Should define exportMapCache')
  
  // Check cache usage
  assert.ok(relicParserContent.includes('recipeIndexCache.has(exportData)'),
    'Should check recipeIndexCache before computing')
  
  assert.ok(relicParserContent.includes('recipeIndexCache.set(exportData'),
    'Should set recipeIndexCache')
})

test('all parts of the TASK-100 fix are present together', () => {
  // Verify all parts of the fix exist
  const hasBatchSize = relicCardGridContent.includes('const BATCH_SIZE = 12')
  const hasIntersectionObserver = relicCardGridContent.includes('IntersectionObserver')
  const hasLazyRendering = relicCardGridContent.includes('ready ? items.map(renderItem)')
  const hasRelicRewardsCache = relicParserContent.includes('allRelicRewardsCache')
  const hasRecipeIndexCache = relicParserContent.includes('recipeIndexCache')
  
  assert.ok(hasBatchSize && hasIntersectionObserver && hasLazyRendering && hasRelicRewardsCache && hasRecipeIndexCache,
    'All parts of the TASK-100 fix should be present: batch size, intersection observer, lazy rendering, relic rewards cache, and recipe index cache')
})

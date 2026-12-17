import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const sourcePath = process.env.P5_MARKET_SOURCE ?? path.join(root, 'src/screens/Market.jsx')

test('Market metrics and tabs cannot shrink below their content height', () => {
  const source = fs.readFileSync(sourcePath, 'utf8')
  const metrics = source.match(/<div className="([^"]+)" data-preview-market-metrics=/)?.[1]
  const tabs = source.match(/<div className="([^"]+)" data-preview-market-tabs=/)?.[1]

  assert.ok(metrics, 'Market metrics wrapper should be present')
  assert.ok(tabs, 'Market tabs wrapper should be present')
  assert.match(metrics, /(?:^| )shrink-0(?: |$)/)
  assert.match(tabs, /(?:^| )shrink-0(?: |$)/)
  assert.doesNotMatch(tabs, /overflow-x-(?:auto|scroll)/)
  assert.match(source, /className=\{`[^`]*shrink-0[^`]*\$\{\n?\s*activeTab/)
})

test('A Sell for Plat / Best for Ducats filter refreshes once prices finish arriving', () => {
  const source = fs.readFileSync(sourcePath, 'utf8')
  // The stock-order effect must re-run when the matching decision count
  // resolves, ordering the filtered list after prices settle. The dependency
  // is null under the All filter, so cards never reshuffle mid-load there.
  assert.match(
    source,
    /stockFilter === "sell_plat" \|\| stockFilter === "ducats"\s*\?\s*marketStockWithPricing\.filter\(i => i\.decision === stockFilter\)\.length\s*:\s*null/,
    'stock order effect should gate a price-driven re-run on decision filters only'
  )
})

test('Price results land in one state update per chunk, not per item', () => {
  const source = fs.readFileSync(sourcePath, 'utf8')
  // Per-item updates each repaint the whole stock screen up to 8 times per
  // chunk while prices stream in, which stalls scrolling on the heavy tabs.
  assert.match(source, /const updates = \{\};/)
  assert.match(source, /setPriceStates\(prev => \(\{ \.\.\.prev, \.\.\.updates \}\)\)/)
})

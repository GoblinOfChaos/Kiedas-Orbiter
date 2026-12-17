import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { getRelicCatalog, getRelicEV, getRelicRewardChance } from '../../src/lib/relicParser.js'
import { sortByChanceDesc } from '../../src/lib/chanceSort.js'
import { compareTextNumeric } from '../../src/lib/textCompare.js'
import { parseInventory } from '../../src/lib/inventoryParser.js'
import { loadRelics, readComponent } from '../helpers/relic-screen-harness.mjs'

test('opening Relics creates only a small first batch, with the real catalogue and owned counts', async () => {
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
  const { exportsBundle, dict } = await loadRealHarness({ dataDir, locale: 'en' })
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
  const inventoryData = parseInventory(raw, exportsBundle, dict, 'en', null)
  const start = performance.now()
  const catalog = getRelicCatalog(exportsBundle)
  const catalogMs = performance.now() - start
  const Relics = loadRelics({ inventoryData, exportData: exportsBundle, allPrices: {}, ExportImages: {} }, {
    getRelicCatalog, getRelicEV, getRelicRewardChance, sortByChanceDesc, compareTextNumeric,
  })
  const renderStart = performance.now()
  const html = renderToStaticMarkup(React.createElement(Relics))
  const cards = (html.match(/data-preview-relic-card=""/g) || []).length
  const images = (html.match(/<img /g) || []).length
  console.log(JSON.stringify({ catalog: catalog.length, ownedGroups: inventoryData.relics.length, catalogMs, cards, images, htmlBytes: Buffer.byteLength(html), preparationMs: performance.now() - renderStart }))
  assert.ok(catalog.length > 12, 'the saved catalogue must exercise more than one batch')
  assert.ok(cards > 0 && cards <= 12, `opening creates ${cards} cards at once; expected at most 12`)
  assert.ok(images > 0, 'the initial cards must still include picture references')
})

test('the grid keeps every item in order, including the last partial batch', () => {
  const Grid = readComponent('../../src/components/RelicCardGrid.jsx', 'RelicCardGrid', { ...React })
  const items = Array.from({ length: 29 }, (_, index) => ({ unique_name: `test-item-${index}` }))
  const batches = Grid({ items, renderItem: () => null, eager: true }).props.children[1]
  assert.deepEqual(batches.flatMap((batch) => batch.props.items), items)
  assert.ok(batches.every((batch) => batch.props.items.length <= 12))
  assert.equal(batches.filter((batch) => batch.props.eager).length, 1)
  assert.equal(batches[0].props.eager, true)
  assert.equal(new Set(batches.map((batch) => batch.key)).size, batches.length)
})

function batchHarness(eager = false) {
  let ready = eager
  let effect
  let callback
  let disconnected = 0
  const scrollArea = {}
  const root = { closest: () => scrollArea }
  const observations = []
  const originalObserver = globalThis.IntersectionObserver
  globalThis.IntersectionObserver = class {
    constructor(fn, options) { callback = fn; observations.push(options) }
    observe(node) { assert.equal(node, root) }
    disconnect() { disconnected += 1 }
  }
  const Batch = readComponent('../../src/components/RelicCardGrid.jsx', 'RelicCardBatch', {
    useState: () => [ready, (value) => { ready = value }],
    useRef: () => ({ current: root }),
    useEffect: (fn) => { effect = fn },
  })
  let drawn = []
  const items = Array.from({ length: 5 }, (_, index) => ({ unique_name: `test-item-${index}` }))
  return {
    render() { drawn = []; return Batch({ items, eager, renderItem: (item) => { drawn.push(item); return item.unique_name } }) },
    commit: () => effect(),
    intersect: (visible) => callback([{ isIntersecting: visible }]),
    restore: () => { globalThis.IntersectionObserver = originalObserver },
    get drawn() { return drawn },
    get disconnected() { return disconnected },
    observations, scrollArea, items,
  }
}

test('offscreen cards wait for scrolling, then keep all their rewards available', () => {
  const batch = batchHarness()
  try {
    const placeholder = batch.render().props.children
    assert.deepEqual(batch.drawn, [])
    assert.equal(placeholder.props['aria-hidden'], 'true')
    assert.deepEqual(placeholder.props.style, { '--rows': 5, '--rows-md': 3, '--rows-xl': 2, '--rows-2xl': 2 })
    const cleanup = batch.commit()
    assert.equal(batch.observations[0].root, batch.scrollArea)
    batch.intersect(false)
    batch.render()
    assert.deepEqual(batch.drawn, [])
    batch.intersect(true)
    assert.equal(batch.disconnected, 1)
    batch.render()
    assert.deepEqual(batch.drawn, batch.items)
    cleanup()
  } finally { batch.restore() }
})

test('leaving the screen cancels waiting work, even if a queued notification arrives', () => {
  const batch = batchHarness()
  try {
    batch.render()
    const cleanup = batch.commit()
    cleanup()
    assert.equal(batch.disconnected, 1)
    batch.intersect(true)
    batch.render()
    assert.deepEqual(batch.drawn, [])
  } finally { batch.restore() }
})

test('older browsers still show the full list when scrolling detection is unavailable', () => {
  const batch = batchHarness()
  try {
    globalThis.IntersectionObserver = undefined
    batch.render()
    batch.commit()
    batch.render()
    assert.deepEqual(batch.drawn, batch.items)
  } finally { batch.restore() }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadRelics } from '../helpers/relic-screen-harness.mjs'

test('Relics scrolls on opening and changing item, but not on an equal refresh', () => {
  let key = 'one', rows, slot = 0, pending = [], scrolls = 0
  const memo = []
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const useMemo = (fn, deps) => {
    const i = slot++, previous = memo[i]
    if (!previous || !same(previous.deps, deps)) memo[i] = { deps, value: fn() }
    return memo[i].value
  }
  const useLayoutEffect = (fn, deps) => {
    const i = slot++, previous = memo[i]
    if (!previous || !same(previous.deps, deps)) pending.push(fn)
    memo[i] = { deps }
  }
  const originalDocument = globalThis.document
  globalThis.document = { querySelector: (selector) => {
    assert.equal(selector, '[data-preview-relic-open]')
    return { scrollIntoView: () => { scrolls++ } }
  } }
  const context = { get inventoryData() { return { relics: rows } }, exportData: null, allPrices: {}, ExportImages: {} }
  const Relics = loadRelics(context, {
    useState: (initial) => [initial, () => {}], useEffect: () => {}, useMemo,
    useCallback: (fn, deps) => useMemo(() => fn, deps), useLayoutEffect,
    useAcquisitionDrawer: () => ({ openKey: key, toggle() {}, close() {} }),
    getAcquisitionInfo: () => ({ sources: [] }), getRelicEV: () => 0,
    getRelicRewardChance: () => 0, sortByChanceDesc: (items) => items,
    compareTextNumeric: (a, b) => a.localeCompare(b),
    PreviewAcquisitionDrawer: () => null,
  })
  const draw = () => {
    rows = ['one', 'two'].map((id) => ({ unique_name: id, name: id, era: 'Lith', refinements: {}, rewards: [], owned: true }))
    slot = 0
    renderToStaticMarkup(React.createElement(Relics))
    const effects = pending; pending = []; effects.forEach((fn) => fn())
  }
  try {
    draw()
    assert.equal(scrolls, 1, 'opening an item scrolls once')
    draw()
    assert.equal(scrolls, 1, 'refreshing equal items does not scroll again')
    key = 'two'
    draw()
    assert.equal(scrolls, 2, 'changing the open item scrolls once more')
  } finally { globalThis.document = originalDocument }
})

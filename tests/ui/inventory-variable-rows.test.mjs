import fs from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { getVirtualRowAtOffset, getVirtualRowWindow, getVirtualScrollModel, measureInventoryRows } from '../../src/lib/inventoryScroll.js'

// Parse only: no app, browser, or build. Run the screen's actual measuring
// callback against small stand-ins for cards and the size observer.
const require = createRequire(import.meta.url)
const reactRequire = createRequire(require.resolve('@vitejs/plugin-react'))
const babelRequire = createRequire(reactRequire.resolve('@babel/core'))
const { parse } = babelRequire('@babel/parser')
const source = fs.readFileSync(new URL('../../src/screens/Inventory.jsx', import.meta.url), 'utf8')
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] })
let measuringCallback
function visit(node) {
  if (!node || typeof node !== 'object') return
  if (node.type === 'CallExpression' && node.callee?.name === 'useLayoutEffect') {
    const callback = node.arguments[0]
    const text = source.slice(callback.start, callback.end)
    if (text.includes('measureInventoryRows(')) measuringCallback = text
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') visit(value)
  }
}
visit(ast)

function measureScreen({ heights = [160, 200, 320, 180], firstRow = 0, cached = null, scrolling = false } = {}) {
  assert.ok(measuringCallback, 'screen must measure content-sized rows')
  const children = heights.map((height) => ({
    height,
    get offsetHeight() { return Math.round(this.height) },
    set offsetHeight(value) { this.height = value },
    getBoundingClientRect() { return { height: this.height } },
  }))
  const grid = { children }
  const observed = []
  const timers = new Map()
  let sizeChanged
  let saved
  let disconnected = false
  const scrollModel = getVirtualScrollModel({ itemCount: 10, columns: 2, rowStride: 184 })
  const environment = {
    virtualRoot: { querySelector: () => grid, clientWidth: 576 }, hasVariableRows: true, isGeneralGrid: true, isScrolling: scrolling,
    measureInventoryRows, currentColumns: 2, getComputedStyle: () => ({ rowGap: '16px' }),
    measurementContextMatches: cached !== null, rowMeasurements: { strides: cached }, firstRow,
    windowMetricsRef: { current: { scrollTop: 0, viewportHeight: 100 } }, getVirtualRowAtOffset, scrollModel,
    pendingScrollAnchorRef: { current: null }, setRowMeasurements: (value) => { saved = value },
    filteredItems: [], windowMetrics: { width: 576 }, locale: 'en', rowStride: 184,
    ResizeObserver: class {
      constructor(callback) { sizeChanged = callback }
      observe(element) { observed.push(element) }
      disconnect() { disconnected = true }
    },
    setTimeout(callback) { timers.set(1, callback); return 1 },
    clearTimeout(id) { timers.delete(id) },
  }
  const cleanup = Function(...Object.keys(environment), `return (${measuringCallback})()`)(...Object.values(environment))
  return { children, grid, observed, timers, cleanup, sizeChanged,
    root: environment.virtualRoot,
    saved: () => saved, disconnected: () => disconnected,
    flush() { for (const callback of timers.values()) callback(); timers.clear() } }
}

test('Inventory records all displayed row heights and observes every card', () => {
  const screen = measureScreen({ firstRow: 2 })
  assert.deepEqual([...screen.saved().strides], [[2, 216], [3, 336]])
  assert.deepEqual(screen.observed, [screen.grid, ...screen.children])
  assert.equal(screen.saved().width, 576)
  assert.equal(screen.saved().columns, 2)
  screen.cleanup()
  assert.equal(screen.disconnected(), true)
})

test('Inventory remeasures a later card when its content changes and cancels waiting work on cleanup', () => {
  const screen = measureScreen({ cached: new Map([[0, 216], [1, 336]]) })
  assert.equal(screen.saved(), undefined, 'unchanged rows need no update')
  screen.children[3].offsetHeight = 400
  screen.sizeChanged()
  screen.sizeChanged()
  assert.equal(screen.timers.size, 1, 'size checks stay limited to one waiting check')
  screen.flush()
  assert.deepEqual([...screen.saved().strides], [[0, 216], [1, 416]])
  screen.sizeChanged()
  screen.cleanup()
  assert.equal(screen.timers.size, 0)
})

test('Inventory does not replace full card measurements with shortened scrolling cards', () => {
  const screen = measureScreen({ scrolling: true, cached: new Map([[0, 216], [1, 336]]) })
  assert.equal(screen.saved(), undefined)
  assert.equal(screen.observed.length, 0)
})

test('Inventory waits for new column measurements before saving heights after a resize', () => {
  const screen = measureScreen({ cached: new Map([[0, 216], [1, 336]]) })
  screen.root.clientWidth = 900
  screen.children[3].offsetHeight = 400
  screen.sizeChanged()
  screen.flush()
  assert.equal(screen.saved(), undefined)
  screen.cleanup()
})

test('Inventory keeps fractional card heights through the last row and after a size change', () => {
  const heights = Array.from({ length: 200 }, (_, index) => index % 2 ? 200.5 : 160)
  const screen = measureScreen({ heights })
  const checkLastRow = (stride) => {
    const model = getVirtualScrollModel({ itemCount: heights.length, columns: 2, rowStride: 184,
      rowStrides: screen.saved().strides, bottomPadding: 16 })
    assert.equal(model.rowOffsets[99], 99 * stride, 'fractional rounding must not accumulate down the list')
    assert.equal(model.rootHeight, 100 * stride + 16)
    const end = model.rootHeight - 300
    const visible = getVirtualRowWindow(model, { scrollTop: end, viewportHeight: 300 })
    assert.equal(visible.lastRow, 100, 'the final card stays reachable')
    assert.equal(visible.top, model.rowOffsets[visible.firstRow])
  }
  checkLastRow(216.5)
  for (let index = 1; index < screen.children.length; index += 2) screen.children[index].height = 240.25
  screen.sizeChanged()
  screen.flush()
  checkLastRow(256.25)
  screen.cleanup()
})

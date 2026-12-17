// TASK-47 check: proves the model-based End/Home fix in the Inventory virtual list.
// The old bug: End scrolled to the DOM scrollHeight (stale, ~6,800 px) instead of the
// full virtual root (~349,000 px), stopping before the final rows. The fix
// (src/lib/inventoryScroll.js + Inventory.jsx:285-395): End targets the MODEL maximum
// getVirtualScrollMaximum (rootHeight - clientHeight from the row model) and a bounded
// settleScrollJump loop re-scrolls until frames stabilize (max 6 passes). FAILS if the
// model maximum is ignored or the settling loop is removed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { getScrollKeyTarget, getVirtualScrollMaximum, getVirtualScrollModel, settleScrollJump } from '../../src/lib/inventoryScroll.js'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')

// the recorded historical numbers: stale DOM height vs true model height
const STALE_DOM_MAX = 6800
const CLIENT = 900
const MODEL = getVirtualScrollModel({ itemCount: 4000, columns: 2, rowStride: 174, bottomPadding: 16 })
const TRUE_MAX = getVirtualScrollMaximum({ ...MODEL, clientHeight: CLIENT })

test('End uses the model maximum, not the stale DOM scrollHeight', () => {
  assert.ok(TRUE_MAX > 300000, 'model root should be ~349k px for the test model, got ' + TRUE_MAX)
  const target = getScrollKeyTarget({ key: 'End', scrollTop: 0, clientHeight: CLIENT, scrollHeight: STALE_DOM_MAX + CLIENT, modelMaximumTop: TRUE_MAX })
  assert.equal(target, TRUE_MAX, 'End must target the model maximum')
  // without the model maximum (old behavior) the same DOM numbers give the stale short jump
  const stale = getScrollKeyTarget({ key: 'End', scrollTop: 0, clientHeight: CLIENT, scrollHeight: STALE_DOM_MAX + CLIENT, modelMaximumTop: null })
  assert.equal(stale, STALE_DOM_MAX, 'sanity: DOM-only target is the stale short value')
  assert.ok(stale < TRUE_MAX / 10, 'demonstrates the old early-stop bug')
})

test('getVirtualScrollMaximum is rootHeight - clientHeight from the row model', () => {
  const max = getVirtualScrollMaximum({ rowCount: 100, rowStride: 174, bottomPadding: 16, clientHeight: 900 })
  assert.equal(max, 100 * 174 + 16 - 900)
})

test('settleScrollJump reaches the true last row even when the DOM height grows late', async () => {
  // fake container: scrollTo clamps to scrollHeight - clientHeight; scrollHeight only
  // becomes the full root after the first pass (virtual root style applied on render)
  const container = {
    scrollTop: 0,
    clientHeight: CLIENT,
    scrollHeight: STALE_DOM_MAX + CLIENT,
    scrollTo({ top }) { this.scrollTop = Math.min(top, this.scrollHeight - this.clientHeight) },
  }
  const raf = (cb) => { queueMicrotask(() => { container.scrollHeight = TRUE_MAX + CLIENT; cb() }) }
  const result = await settleScrollJump({
    container,
    requestAnimationFrame: raf,
    getTarget: ({ clientHeight }) => getVirtualScrollMaximum({ ...MODEL, clientHeight }),
  })
  console.log('[task-47] settle result:', JSON.stringify(result))
  assert.equal(result.target, TRUE_MAX)
  assert.equal(container.scrollTop, TRUE_MAX, 'must land on the true maximum, not the stale DOM value')
  assert.ok(result.passes <= 6, 'bounded settling loop')
})

test('settleScrollJump is bounded (maxPasses) and resolves even with a stubborn container', async () => {
  const container = { scrollTop: 0, clientHeight: 100, scrollHeight: 5000, scrollTo({ top }) { this.scrollTop = Math.min(top, 4900) } }
  let calls = 0
  const raf = (cb) => { calls++; queueMicrotask(cb) }
  const result = await settleScrollJump({ container, requestAnimationFrame: raf, getTarget: () => 999999, maxPasses: 6 })
  assert.ok(result.passes <= 6 && calls <= 7)
})

test('Inventory wires End/Home through settleScrollJump with the model maximum and logs jumps', () => {
  const src = read('src/screens/Inventory.jsx')
  assert.ok(src.includes('settleScrollJump({'), 'End/Home must use the settling loop')
  assert.ok(src.includes('return getModelMaximum(clientHeight)'), 'End target must be the model maximum')
  assert.ok(src.includes("logEvent('inventory.scroll.key_jump'"), 'key_jump logging present')
  assert.ok(src.includes("inventory.scroll.key_jump_incomplete"), 'incomplete-jump warning present')
  assert.ok(src.includes('getVirtualScrollMaximum'), 'model maximum helper used')
})

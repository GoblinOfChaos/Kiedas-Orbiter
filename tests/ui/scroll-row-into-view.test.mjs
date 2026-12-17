import test from 'node:test'
import assert from 'node:assert/strict'
import { rowScrollDelta, scrollRowIntoView } from '../../src/lib/scrollRowIntoView.js'

const band = { visibleTop: 100, visibleBottom: 600 }

test('a row already inside the visible band needs no scroll', () => {
  assert.equal(rowScrollDelta({ rowTop: 200, rowHeight: 300, ...band }), 0)
})

test('a row below the band scrolls down just enough, keeping the margin', () => {
  assert.equal(rowScrollDelta({ rowTop: 500, rowHeight: 300, margin: 16, ...band }), 500 + 300 + 16 - 600)
})

test('a row above the band (or under a sticky header) scrolls up just enough', () => {
  assert.equal(rowScrollDelta({ rowTop: 60, rowHeight: 300, margin: 16, ...band }), 60 - 16 - 100)
})

test('a row taller than the band keeps its top edge visible', () => {
  const d = rowScrollDelta({ rowTop: 300, rowHeight: 900, margin: 16, ...band })
  assert.equal(d, 300 - 16 - 100)
})

test('bottom alignment keeps the original Foundry behavior for a tall row', () => {
  assert.equal(rowScrollDelta({ rowTop: 300, rowHeight: 900, margin: 0, alignBottom: true, ...band }), 600)
})


test('variable row offsets and the drawn card position guide scrolling', () => {
  const container = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 300 }), querySelector: () => null };
  const root = { getBoundingClientRect: () => ({ top: 0 }) };
  scrollRowIntoView({ container, root, index: 2, columns: 1, rowStride: 100, rowOffsets: [0, 100, 250, 400], margin: 0 });
  assert.equal(container.scrollTop, 100);
  container.scrollTop = 0;
  scrollRowIntoView({ container, root, index: 2, columns: 1, rowStride: 100, rowOffsets: [0, 100, 250, 400], drawnRect: { top: 200, height: 150 }, margin: 0 });
  assert.equal(container.scrollTop, 50);
});

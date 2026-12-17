import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { sidePanelRoom, SIDE_PANEL_WIDTH, SIDE_PANEL_MIN_LIST_WIDTH } from '../../src/lib/sidePanelRoom.js'

const readSource = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8')
const requireFn = createRequire(import.meta.url)
const { transformSync } = createRequire(requireFn.resolve('vite'))('esbuild')

test('edited riven panel files still parse as JSX/JS', () => {
  for (const file of ['../../src/screens/Rivens.jsx', '../../src/components/RivenGradeDrawer.jsx', '../../src/components/PreviewRivensLayout.jsx']) {
    assert.doesNotThrow(() => transformSync(readSource(file), { loader: 'jsx', jsx: 'automatic', format: 'esm' }), file)
  }
})

// The preview route section (main.preview-route-viewport) spans the window
// width minus the expanded preview navigation column (248px).
const NAV_WIDTH = 248
const SECTION_AT_1400x900 = 1400 - NAV_WIDTH
const SECTION_AT_900x560 = 900 - NAV_WIDTH

test('room/no-room decision: wide window (1400x900) leaves room to re-flow the list beside the panel', () => {
  assert.equal(SIDE_PANEL_WIDTH, 384)
  assert.equal(sidePanelRoom(SECTION_AT_1400x900), true, '1400x900 has room')
  assert.ok(SECTION_AT_1400x900 - SIDE_PANEL_WIDTH >= SIDE_PANEL_MIN_LIST_WIDTH, 'list keeps at least a full card column')
})

test('room/no-room decision: narrow window (900x560) still floats the panel with an uncovered column for the open card', () => {
  assert.equal(sidePanelRoom(SECTION_AT_900x560), true, '900x560 still fits panel + one card column')
  // List keeps a usable column after the page's px-8 gutters and the reserve
  // (a few px of scrollbar tolerance included by the >= ~180px expectation).
  const listWidth = SECTION_AT_900x560 - 64 - SIDE_PANEL_WIDTH
  assert.ok(listWidth >= SIDE_PANEL_MIN_LIST_WIDTH - 20, `reserved list stays usable (${listWidth}px)`)
})

test('room/no-room decision: sections too small for panel + one column keep the panel floating with no reserve', () => {
  assert.equal(sidePanelRoom(SECTION_AT_900x560 - SIDE_PANEL_WIDTH - SIDE_PANEL_MIN_LIST_WIDTH), false)
  for (const width of [0, NaN, undefined, null, '600', -384]) {
    assert.equal(sidePanelRoom(width), false, String(width))
  }
  for (const width of [384, 383, 300]) {
    assert.equal(sidePanelRoom(width, SIDE_PANEL_WIDTH, SIDE_PANEL_MIN_LIST_WIDTH), false, `panel-only width ${width}`)
  }
  assert.equal(sidePanelRoom(SIDE_PANEL_WIDTH + SIDE_PANEL_MIN_LIST_WIDTH), true, 'exactly panel + one card column has room')
  assert.equal(sidePanelRoom(SIDE_PANEL_WIDTH + SIDE_PANEL_MIN_LIST_WIDTH - 1), false, 'one px under the room threshold floats')
})

test('Rivens wires the room decision: measured section width, right-gap reserve, open-card outline and scroll', () => {
  const rivens = readSource('../../src/screens/Rivens.jsx')
  assert.match(rivens, /from '\.\.\/lib\/sidePanelRoom'/)
  assert.match(rivens, /sidePanelRoom\(sectionWidth\)/)
  // the whole screen (filters included) gives up the panel's width, not just the card grid
  assert.match(rivens, /reserveRight=\{panelReserve\}/)
  // the open card is marked so it can be scrolled into the uncovered part
  assert.match(rivens, /data-preview-riven-open=\{IS_PREVIEW && isOpen \? '' : undefined\}/)
  assert.match(rivens, /querySelector\('\[data-preview-riven-open\]'\)/)
  assert.match(rivens, /scrollIntoView\(\{ block: 'nearest' \}\)/)
  // panel is closed by Escape and by a click outside panel and cards
  assert.match(rivens, /usePanelClosingRule\(/)
  assert.match(rivens, /data-riven-grade-panel/)
})

test('PreviewRivensLayout reports its measured section width', () => {
  const layout = readSource('../../src/components/PreviewRivensLayout.jsx')
  assert.match(layout, /useSectionWidth\(/)
  assert.match(layout, /paddingRight: `\$\{reserveRight\}px`/)
})

test('grade panel width is capped below the lg breakpoint so a narrow window keeps part of the list uncovered', () => {
  const drawer = readSource('../../src/components/RivenGradeDrawer.jsx')
  assert.match(drawer, /absolute inset-y-0 right-0 z-40 w-full sm:max-w-sm/)
})

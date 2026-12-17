import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { sidePanelRoom } from '../../src/lib/sidePanelRoom.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// Overridable so the suite can be pointed at a pristine copy of src/ to
// prove it fails on the original code (same pattern as item-panel-room.test.mjs).
const sourceRoot = process.env.INVENTORY_PANEL_SOURCE_ROOT || root
const read = (file) => fs.readFileSync(path.join(sourceRoot, file), 'utf8')

const requireFn = createRequire(import.meta.url)
const { transformSync } = createRequire(requireFn.resolve('vite'))('esbuild')

const INVENTORY = path.join(root, 'src/screens/Inventory.jsx').slice(root.length + 1)
const PRIME_SET_CARD = path.join(root, 'src/components/PrimeSetCard.jsx').slice(root.length + 1)

test('edited Inventory files still parse as JSX/JS', () => {
  for (const file of [INVENTORY, PRIME_SET_CARD]) {
    assert.doesNotThrow(() => transformSync(read(file), { loader: 'jsx', jsx: 'automatic', format: 'esm' }), file)
  }
})

// Geometry mirrors tests/ui/item-panel-room.test.mjs: the preview route
// section spans the window width minus the expanded preview navigation
// column (248px). Inventory additionally has a category navigator column
// (w-48 = 192px) and a gap-4 (16px) to the left of the measured content
// column; below the lg breakpoint (1024px) the navigator is hidden.
const NAV_WIDTH = 248
const NAVIGATOR_WIDTH = 192
const NAVIGATOR_GAP = 16
const SECTION_AT_1400x900 = 1400 - NAV_WIDTH - NAVIGATOR_WIDTH - NAVIGATOR_GAP
// At 900px wide the navigator is hidden (below lg) and the panel is 465px.
const SECTION_AT_900x560 = 900 - NAV_WIDTH

test('wide window (1400x900): the Inventory content column has room beside the 520px panel', () => {
  assert.equal(sidePanelRoom(SECTION_AT_1400x900, 520), true, 'content column (without the navigator) has room')
  assert.ok(SECTION_AT_1400x900 - 520 >= 200, 'the list keeps more than one card column beside the panel')
})

test('narrow window (900x560): no room beside the 465px panel, so the panel keeps floating behaviour', () => {
  assert.equal(sidePanelRoom(SECTION_AT_900x560, 465), false, '900x560 keeps the backdrop + focus-trap behaviour')
})

test('Inventory wires the side-by-side item panel like the other screens', () => {
  const src = read(INVENTORY)
  assert.match(src, /useSidePanelRoom\(/, 'uses the shared hook')
  assert.match(src, /enabled: IS_PREVIEW/, 'room decision only applies in Preview')
  assert.match(src, /open: !!openItem/, 'the decision follows the open drawer key')
  assert.match(src, /sideBySide=\{sideBySide\}/, 'passes sideBySide to the shared panel')
  assert.match(src, /scrollRowIntoView\(/, 'scrolls the open card\'s row via the shared arithmetic')
})

test('Inventory measures its content column and reserves the panel width there', () => {
  const src = read(INVENTORY)
  // The preview-only content column (the node right of the category
  // navigator) is measured with a ResizeObserver, like PreviewModsLayout.
  assert.match(src, /useSectionWidth\(sectionNode/, 'measures the section with the shared hook')
  assert.match(src, /\[sectionNode, setSectionNode\]/, 'measures the rendered section node')
  // The reserve is a right padding on that same section so the sticky
  // header and the filter controls narrow with the list and none of them
  // sits under the floating panel.
  assert.match(src, /paddingRight: `\$\{panelReserve\}px`/, 'reserves a right gap equal to the panel width')
  assert.match(src, /setSectionNode}/, 'the measured node is attached in the preview route branch')
})

test('Inventory outlines the open card and keeps a scroll margin on every tab\'s rows', () => {
  const src = read(INVENTORY)
  const card = read(PRIME_SET_CARD)
  // One outlined row renderer per tab: general grid Card, list view Card,
  // arcanes wrapper, ayatan card (Inventory.jsx) and prime sets
  // (PrimeSetCard.jsx).
  const count = (text, pattern) => (text.match(pattern) ?? []).length
  const outlines = count(src, /outline outline-2 outline-kronos-accent outline-offset-4/g)
    + count(card, /outline outline-2 outline-kronos-accent outline-offset-4/g)
  const margins = count(src, /scroll-my-4/g) + count(card, /scroll-my-4/g)
  const markers = count(src, /data-preview-inventory-open=/g) + count(card, /data-preview-inventory-open=/g)
  assert.ok(outlines >= 5, `outlined row renderers: ${outlines}`)
  assert.ok(margins >= 5, `scroll-my-4 row renderers: ${margins}`)
  assert.ok(markers >= 5, `data-preview-inventory-open row renderers: ${markers}`)
})

test('Inventory scrolls the open card by its real row position in the virtual model', () => {
  const src = read(INVENTORY)
  // scrollModel.rowOffsets (measured rows included) locate the row; a row's
  // height comes from its own offset pair - never from a uniform stride.
  assert.match(src, /scrollModel\.rowOffsets\[/)
  assert.match(src, /panelItemsRef\.current\.findIndex\(\(it\) => \(it\.setPath \|\| it\.unique_name\) === openKey\)/)
  assert.match(src, /panelReserve/, 're-scrolls when the reserve re-flows the list')
})

test('Inventory asks for more room beside the panel on Prime Sets and Ayatan (fixed column layouts)', () => {
  const inventory = read('src/screens/Inventory.jsx')
  assert.match(inventory, /const panelMinListWidth = isPrimeParts \? \(wideViewport \? PRIME_SETS_WIDE_MIN_LIST_WIDTH : PRIME_SETS_NARROW_MIN_LIST_WIDTH\)/)
  assert.match(inventory, /minListWidth: panelMinListWidth/)
})

test('PrimeSetCard outlines the open set without changing today\'s default rendering', () => {
  const card = read(PRIME_SET_CARD)
  assert.match(card, /isOpen = false/, 'isOpen is an optional prop defaulting off')
  assert.match(card, /outline outline-2 outline-kronos-accent outline-offset-4/)
  assert.match(card, /data-preview-inventory-open=\{isOpen \? '' : undefined\}/)
  const inventory = read(INVENTORY)
  assert.match(inventory, /isOpen=\{IS_PREVIEW && \(set\.setPath \|\| set\.unique_name\) === openKey\}/)
})

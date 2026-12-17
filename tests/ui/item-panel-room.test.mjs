import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import {
  sidePanelRoom,
  PREVIEW_ACQ_PANEL_WIDTH,
  PREVIEW_ACQ_PANEL_WIDTH_NARROW,
  previewAcqPanelWidth,
} from '../../src/lib/sidePanelRoom.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// Overridable so the suite can be pointed at a pristine copy of src/ to
// prove it fails on the original code (same pattern as rivens-scroll.test.mjs).
const sourceRoot = process.env.ITEM_PANEL_SOURCE_ROOT || root
const readSource = (file) => fs.readFileSync(path.join(sourceRoot, file.replace(/^\.\.\/\.\.\//, '')), 'utf8')
const requireFn = createRequire(import.meta.url)
const { transformSync } = createRequire(requireFn.resolve('vite'))('esbuild')

const FILES = [
  '../../src/preview/acquisition/PreviewAcquisitionDrawer.jsx',
  '../../src/lib/useSidePanelRoom.js',
  '../../src/components/PreviewModsLayout.jsx',
  '../../src/components/PreviewRelicsLayout.jsx',
  '../../src/components/PreviewCosmeticsLayout.jsx',
  '../../src/screens/Mods.jsx',
  '../../src/screens/Relics.jsx',
  '../../src/screens/Cosmetics.jsx',
]

test('edited item-panel files still parse as JSX/JS', () => {
  for (const file of FILES) {
    assert.doesNotThrow(() => transformSync(readSource(file), { loader: 'jsx', jsx: 'automatic', format: 'esm' }), file)
  }
})

// Geometry mirrors tests/ui/side-panel-room.test.mjs: the preview route
// section spans the window width minus the expanded preview navigation
// column (248px). Mods and Cosmetics additionally have a category navigator
// column (w-48 = 192px) and a gap-4 (16px) to the left of the measured
// content column; below the lg breakpoint (1024px) the navigator is hidden.
const NAV_WIDTH = 248
const NAVIGATOR_WIDTH = 192
const NAVIGATOR_GAP = 16
const SECTION_MODS_COSMETICS_AT_1400x900 = 1400 - NAV_WIDTH - NAVIGATOR_WIDTH - NAVIGATOR_GAP
const SECTION_RELICS_AT_1400x900 = 1400 - NAV_WIDTH
// At 900px wide the navigator is hidden (below lg) and the panel is 465px.
const SECTION_AT_900x560 = 900 - NAV_WIDTH

test('panel widths match preview-acquisition.css (520px, 465px at max-width 900px)', () => {
  assert.equal(PREVIEW_ACQ_PANEL_WIDTH, 520)
  assert.equal(PREVIEW_ACQ_PANEL_WIDTH_NARROW, 465)
  assert.equal(previewAcqPanelWidth(false), 520)
  assert.equal(previewAcqPanelWidth(true), 465)
})

test('wide window (1400x900): every screen section leaves room beside the 520px panel', () => {
  assert.equal(sidePanelRoom(SECTION_MODS_COSMETICS_AT_1400x900, 520), true, 'Mods/Cosmetics content column has room')
  assert.equal(sidePanelRoom(SECTION_RELICS_AT_1400x900, 520), true, 'Relics section has room')
  // After the reserve, the list keeps more than one card column (the shared
  // 200px minimum) on every screen.
  for (const sectionWidth of [SECTION_MODS_COSMETICS_AT_1400x900, SECTION_RELICS_AT_1400x900]) {
    assert.ok(sectionWidth - 520 >= 200, `section ${sectionWidth} keeps a usable list beside the panel`)
  }
})

test('narrow window (900x560): no room beside the 465px panel, so the panel keeps today\'s floating behaviour', () => {
  assert.equal(sidePanelRoom(SECTION_AT_900x560, 465), false, '900x560 keeps the backdrop + focus-trap behaviour')
})

test('shared hook defers to sidePanelRoom with the responsive panel width', () => {
  const hook = readSource('../../src/lib/useSidePanelRoom.js')
  assert.match(hook, /from '\.\/sidePanelRoom'/)
  assert.match(hook, /sidePanelRoom\(sectionWidth, panelWidth, minListWidth\)/)
  assert.match(hook, /matchMedia/)
  assert.match(hook, /reserve: hasRoom \? panelWidth : 0/)
})

test('shared drawer supports sideBySide: no backdrop, aria-modal false, no focus trap, Escape still closes', () => {
  const drawer = readSource('../../src/preview/acquisition/PreviewAcquisitionDrawer.jsx')
  assert.match(drawer, /sideBySide = false/, 'sideBySide is an optional prop defaulting to today\'s behaviour')
  assert.match(drawer, /\{!sideBySide &&/, 'backdrop only renders when not side-by-side')
  assert.match(drawer, /aria-modal=\{sideBySide \? false : true\}/)
  assert.match(drawer, /if \(!sideBySide\) focusable\(\)\[0\]\?\.focus\(\)/)
  assert.match(drawer, /sideBySide \|\| event\.key !== 'Tab'/)
  assert.equal((drawer.match(/event\.key === 'Escape'/g) || []).length, 1)
  assert.match(drawer, /handlePanelEscape\(event, onClose\)/)
})

function assertScreenWired(name, file, { openMarker, scrollRefQuery, windowed = false }) {
  const src = readSource(file)
  assert.match(src, /useSidePanelRoom\(/, `${name}: uses the shared hook`)
  assert.match(src, /sideBySide=\{sideBySide\}/, `${name}: passes sideBySide to the shared panel`)
  assert.match(src, /onSectionWidth=\{IS_PREVIEW \? setSectionWidth : undefined\}/, `${name}: measures its section`)
  assert.match(src, /reserveRight=\{panelReserve\}/, `${name}: reserves the panel width`)
  assert.match(src, new RegExp(`data-preview-${openMarker}=\\{`), `${name}: marks the open card`)
  if (windowed) {
    // Windowed grids draw only the rows near the screen: scroll by the open card's row, not a drawn card.
    assert.match(src, /scrollRowIntoView\(\{/, `${name}: scrolls to the open card's row`)
    assert.match(src, /columns: windowMetrics\.columns/, `${name}: uses the current column count`)
  } else {
    assert.match(src, new RegExp(`querySelector\\('\\[data-preview-${openMarker}\\]'\\)`), `${name}: finds the open card for scrolling`)
    assert.match(src, /scrollIntoView\(\{ block: 'nearest' \}\)/, `${name}: scrolls the open card into view`)
  }
  assert.match(src, /scroll-my-4/, `${name}: keeps a scroll margin on the cards`)
  assert.match(src, /outline outline-2 outline-kronos-accent outline-offset-4/, `${name}: outlines the open card`)
  if (scrollRefQuery) assert.match(src, scrollRefQuery, `${name}: scrolls inside the page scroll area`)
}

test('Mods wires the side-by-side item panel', () => {
  assertScreenWired('Mods', '../../src/screens/Mods.jsx', {
    openMarker: 'mod-open',
    windowed: true,
  })
})

test('Relics wires the side-by-side item panel', () => {
  assertScreenWired('Relics', '../../src/screens/Relics.jsx', {
    openMarker: 'relic-open',
  })
})

test('Cosmetics wires the side-by-side item panel', () => {
  assertScreenWired('Cosmetics', '../../src/screens/Cosmetics.jsx', {
    openMarker: 'cosmetic-open',
    windowed: true,
  })
})

test('the three layout components report their measured section width and apply the reserve', () => {
  for (const file of [
    '../../src/components/PreviewModsLayout.jsx',
    '../../src/components/PreviewRelicsLayout.jsx',
    '../../src/components/PreviewCosmeticsLayout.jsx',
  ]) {
    const layout = readSource(file)
    assert.match(layout, /useSectionWidth\(/, file)
    assert.match(layout, /paddingRight: `\$\{reserveRight\}px`/, file)

  }
})

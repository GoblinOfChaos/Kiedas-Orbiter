import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { sidePanelRoom } from '../../src/lib/sidePanelRoom.js'

const source = fs.readFileSync(new URL('../../src/screens/Foundry.jsx', import.meta.url), 'utf8')

test('Foundry reserves room only for a measured preview panel', () => {
  assert.equal(sidePanelRoom(1152, 384), true)
  assert.equal(sidePanelRoom(500, 384), false)
  assert.match(source, /sidePanelRoom\(sectionWidth, SIDE_PANEL_WIDTH\)/)
  assert.match(source, /paddingRight: `\$\{panelReserve\}px`/)
  assert.match(source, /!hideBackdrop && <div className="preview-acq-backdrop"/)
  assert.match(source, /hideBackdrop=\{Boolean\(panelReserve\)\}/)
})

test('selected card toggles and its virtual row is brought into view', () => {
  assert.match(source, /selected \? 'border-kronos-accent ring-1 ring-kronos-accent\/50'/)
  assert.match(source, /current === item\.unique_name \? null : item\.unique_name/)
  assert.match(source, /panelItemsRef\.current\.findIndex\(\(item\) => item\.unique_name === selectedName\)/)
  assert.match(source, /getGridColumnCount\(\{ containerWidth: virtualRoot\.clientWidth/)
  assert.match(source, /scrollRowIntoView\(/)
  assert.match(source, /usePanelClosingRule\(/)
  assert.match(source, /onClick=\{onClose\}[^>]*>\{t\('foundry\.close'\)\}/)
})

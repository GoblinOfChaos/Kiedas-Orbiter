import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { sidePanelRoom } from '../../src/lib/sidePanelRoom.js'

const source = fs.readFileSync(new URL('../../src/screens/FarmingTargets.jsx', import.meta.url), 'utf8')

test('farming reserves space for the shared panel and keeps the clicked button visible', () => {
  assert.match(source, /useSidePanelRoom\(/)
  assert.match(source, /useSectionWidth\(/)
  assert.match(source, /paddingRight: `\$\{panelReserve\}px`/)
  assert.match(source, /sideBySide=\{sideBySide\}/)
  assert.match(source, /scrollIntoView\(\{ block: 'nearest' \}\)/)
  assert.match(source, /toggle\(row\.itemType, event\.currentTarget\)/)
  assert.match(source, /onHowToGet\(row\.place\.uniqueName, event\.currentTarget\)/)
})

test('window sizes choose the existing wide and narrow behavior', () => {
  assert.equal(sidePanelRoom(1400 - 248, 520), true)
  assert.equal(sidePanelRoom(900 - 248, 465), false)
})

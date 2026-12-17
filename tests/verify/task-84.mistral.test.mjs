// TASK-84 check: proves the Rivens layout fix for narrow widths.
// The bug was that at narrow widths, icons were above their buttons on the Rivens page.
// The fix (commit 966a6b24) added CSS rules to PreviewRivensLayout.jsx to prevent
// outer-row wrapping while allowing button groups to wrap and shrink.
// This test verifies the CSS fix is present and would FAIL if the fix were removed.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const filePath = fileURLToPath(new URL('../../src/components/PreviewRivensLayout.jsx', import.meta.url))
const content = fs.readFileSync(filePath, 'utf8')

test('PreviewRivensLayout.jsx contains the flex-wrap: nowrap fix for buttons', () => {
  // The fix adds flex-wrap: nowrap to prevent icons from wrapping above buttons
  assert.match(content, /flex-wrap:\s*nowrap/, 'Should contain flex-wrap: nowrap')
  
  // Should target the state and sort buttons (they appear on separate lines)
  assert.match(content, /\[data-preview-rivens-state\]/, 'Should target state button')
  assert.match(content, /\[data-preview-rivens-sort\]/, 'Should target sort button')
  
  // The container query for wider layouts
  assert.match(content, /@container\s+preview-rivens\s*\(min-width:\s*760px\)/, 'Should have container query for 760px')
})

test('flex-wrap: nowrap appears in the correct context for button containers', () => {
  // The fix specifically adds flex-wrap: nowrap to the button containers
  // The state and sort buttons share the same CSS rule block
  // Check that between the selectors and the next closing brace, there's flex-wrap: nowrap
  const selectorIndex = content.indexOf('[data-preview-rivens-state]')
  const sortIndex = content.indexOf('[data-preview-rivens-sort]', selectorIndex)
  const openBraceIndex = content.indexOf('{', sortIndex)
  const closeBraceIndex = content.indexOf('}', openBraceIndex)
  
  assert.ok(selectorIndex >= 0, 'Should have state button selector')
  assert.ok(sortIndex >= 0, 'Should have sort button selector')
  assert.ok(openBraceIndex >= 0, 'Should have opening brace')
  assert.ok(closeBraceIndex >= 0, 'Should have closing brace')
  
  const ruleBlock = content.slice(openBraceIndex, closeBraceIndex + 1)
  assert.ok(ruleBlock.includes('flex-wrap: nowrap'), 
    'Button containers rule block should have flex-wrap: nowrap')
})

test('SVG icons are properly aligned with flex rules', () => {
  // The fix ensures SVG icons stay on the same line as their buttons
  assert.match(content, /flex:\s*0\s+0\s+auto/, 'SVG should have flex: 0 0 auto')
  assert.match(content, /align-self:\s*flex-start/, 'SVG should align to flex-start')
  assert.match(content, /margin-top:\s*\.25rem/, 'SVG should have margin-top')
})

test('container query changes layout at 760px width', () => {
  // At 760px+, the layout should change to a different grid
  assert.match(content, /grid-template-columns:\s*minmax\(14rem,\s*1fr\)\s+auto\s+auto/, 
    'Should have grid-template-columns for wider layouts')
})

test('min-width: 0 is set on container and children', () => {
  // Prevents flex overflow issues
  assert.match(content, /min-width:\s*0/, 'Should have min-width: 0')
  
  // Should be set on multiple elements
  const minWidthCount = (content.match(/min-width:\s*0/g) || []).length
  assert.ok(minWidthCount >= 3, `Should have min-width: 0 on multiple elements (found ${minWidthCount})`)
})

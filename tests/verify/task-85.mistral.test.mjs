// TASK-85 check: proves the PrimeSetCard fix for clipped part cells.
// The bug was that at medium window widths, narrow cards clipped their last part cell.
// The fix (commit 99b7c004) changed the grid layout in PrimeSetCard.jsx to use
// repeat(auto-fit, minmax(min(64px, 100%), 1fr)) with conditional padding and
// min-w-0/break-words on cells to allow wrapping and prevent clipping.
// This test verifies the fix is present and would FAIL if the fix were removed.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const taskRoot = resolve(__dirname, '../../')
const primeSetCardPath = resolve(taskRoot, 'src/components/PrimeSetCard.jsx')
const content = fs.readFileSync(primeSetCardPath, 'utf-8')

test('grid uses auto-fit with minmax(min(64px, 100%), 1fr) for wrapping columns', () => {
  // The fix replaces fixed repeat(N, 1fr) with auto-fit and minmax
  assert.ok(content.includes('repeat(auto-fit, minmax(min(64px, 100%), 1fr))'),
    'Grid should use auto-fit with minmax(min(64px, 100%), 1fr) to allow wrapping')
})

test('part cell padding is conditional on parts.length >= 5', () => {
  // Smaller padding for 5+ parts (p-1.5) vs default (p-3)
  assert.ok(content.includes("set.parts.length >= 5 ? 'p-1.5' : 'p-3'"),
    'Part cell padding should be conditional: p-1.5 for 5+ parts, p-3 otherwise')
})

test('part cells have min-w-0 and wrap-break-word to prevent clipping', () => {
  // Cells should have no forced minimum width and allow text wrapping
  assert.ok(content.includes('min-w-0'),
    'Part cells should have min-w-0 to prevent forced minimum width')
  assert.ok(content.includes('wrap-break-word'),
    'Part cells should have wrap-break-word to allow text wrapping')
})

test('part label text has whitespace-normal and wrap-break-word', () => {
  // The part name text should wrap properly
  assert.ok(content.includes('whitespace-normal wrap-break-word'),
    'Part label should have whitespace-normal and wrap-break-word for text wrapping')
})

test('all fix elements are present together', () => {
  // Verify all parts of the fix exist in the same file
  const hasGridFix = content.includes('repeat(auto-fit, minmax(min(64px, 100%), 1fr))')
  const hasPaddingFix = content.includes("set.parts.length >= 5 ? 'p-1.5' : 'p-3'")
  const hasMinWidthFix = content.includes('min-w-0')
  const hasBreakWordsFix = content.includes('wrap-break-word')
  
  assert.ok(hasGridFix && hasPaddingFix && hasMinWidthFix && hasBreakWordsFix,
    'All parts of the TASK-85 fix should be present in PrimeSetCard.jsx')
})

// TASK-14 check: proves the "currency row scrollbar broken into pieces" fix is in place.
// The fix (826fcd34) gave the Inventory currency row one continuous themed scrollbar:
// the row uses the custom-scrollbar + inventory-currency-scrollbar classes (no inline
// scrollbar-width, which WebKitGTK draws as a broken native overlay), and index.css has
// a dedicated block that hides scrollbar buttons and makes track-pieces transparent so
// only one bar is visible. FAILS if those classes/rules are removed or the inline
// scrollbarWidth style comes back.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadCss } from '../ui/_flatCss.mjs'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const component = read('src/components/PreviewInventoryLayout.jsx')
const css = loadCss().toString()

test('the currency row uses the themed scrollbar classes and horizontal-only overflow', () => {
  const row = component.match(/<div[^>]*inventory-currency-scrollbar[^>]*>/)
  assert.ok(row, 'currency row div with inventory-currency-scrollbar class not found')
  const tag = row[0]
  assert.match(tag, /custom-scrollbar/, 'row must carry custom-scrollbar')
  assert.match(tag, /overflow-x-auto/, 'row must scroll horizontally')
  assert.match(tag, /overflow-y-hidden/, 'row must hide vertical overflow')
})

test('the currency row has no inline scrollbar-width style (the broken native-overlay cause)', () => {
  assert.ok(!/scrollbarWidth|scrollbar-width|scrollbar-color/i.test(component.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')),
    'component still sets a standard scrollbar-width/color style outside comments')
})

test('index.css gives the currency row one continuous bar: buttons hidden, track-piece transparent', () => {
  const block = css.match(/\.inventory-currency-scrollbar::-webkit-scrollbar:horizontal\s*\{[^}]*\}[\s\S]*?(?=\n  \/\*|\n\})/)
  assert.ok(css.includes('.inventory-currency-scrollbar::-webkit-scrollbar:horizontal'), 'horizontal bar rule missing')
  assert.match(css, /\.inventory-currency-scrollbar::-webkit-scrollbar-button:horizontal\s*\{\s*display:\s*none;\s*width:\s*0;/, 'scrollbar buttons must be hidden')
  assert.match(css, /\.inventory-currency-scrollbar::-webkit-scrollbar-track-piece:horizontal\s*\{\s*background:\s*transparent;\s*border:\s*0;/, 'track-piece must be transparent (no segmented track)')
  assert.match(css, /\.inventory-currency-scrollbar::-webkit-scrollbar-track:horizontal\s*\{[^}]*border-radius:\s*10px;/, 'one rounded visible track')
  assert.match(css, /\.inventory-currency-scrollbar::-webkit-scrollbar-thumb:horizontal\s*\{[^}]*min-width:\s*32px;/, 'single thumb with min-width')
})

test('the shared custom-scrollbar base rule still exists (8px bar, transparent track, rounded thumb)', () => {
  assert.match(css, /\.custom-scrollbar::-webkit-scrollbar\s*\{\s*height:\s*8px;\s*width:\s*8px;/)
  assert.match(css, /\.custom-scrollbar::-webkit-scrollbar-track\s*\{\s*background:\s*transparent;/)
  assert.match(css, /\.custom-scrollbar::-webkit-scrollbar-thumb\s*\{[^}]*border-radius:\s*10px;/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadCss } from './_flatCss.mjs'

const css = loadCss()
const layout = fs.readFileSync(new URL('../../src/components/PreviewInventoryLayout.jsx', import.meta.url), 'utf8')
const selector = '.inventory-currency-scrollbar'

function declarations(part) {
  const result = {}
  css.walkRules(`${selector}::-webkit-scrollbar${part}`, rule => {
    rule.walkDecls(declaration => { result[declaration.prop] = declaration.value })
  })
  return result
}

test('currency row alone opts into its scrollbar appearance while keeping horizontal scrolling', () => {
  const rowClass = layout.match(/className="([^"]*inventory-currency-scrollbar[^"]*)"/)?.[1]
  assert.ok(rowClass, 'currency row needs its own scrollbar appearance')
  for (const name of ['overflow-x-auto', 'overflow-y-hidden', 'custom-scrollbar']) {
    assert.ok(rowClass.split(' ').includes(name), name)
  }
  assert.equal((layout.match(/inventory-currency-scrollbar/g) || []).length, 1)
})

test('currency scrollbar has a continuous themed track beneath both sides of the thumb', () => {
  assert.equal(declarations('-track:horizontal').background, 'var(--color-panel)')
  assert.equal(declarations('-track-piece:horizontal').background, 'transparent')
  assert.equal(declarations('-track-piece:horizontal').border, '0')
})

test('currency scrollbar suppresses native button pieces and keeps a legible horizontal thumb', () => {
  assert.equal(declarations(':horizontal').height, '8px')
  assert.equal(declarations('-button:horizontal').display, 'none')
  assert.equal(declarations('-button:horizontal').width, '0')
  assert.equal(declarations('-thumb:horizontal')['min-width'], '32px')
  assert.equal(declarations('-thumb:horizontal').background, 'rgba(var(--color-accent-rgb), 0.35)')
  assert.equal(declarations('-thumb:horizontal:hover').background, 'rgba(var(--color-accent-rgb), 0.7)')
  css.walkRules(rule => {
    if (!rule.selector.includes(selector)) return
    rule.walkDecls(declaration => {
      assert.ok(!['scrollbar-width', 'scrollbar-color'].includes(declaration.prop), 'keep WebKitGTK themed scrollbar rules')
    })
  })
})

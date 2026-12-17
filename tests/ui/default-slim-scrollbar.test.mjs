import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadCss } from './_flatCss.mjs'

const cssText = fs.readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8')
const css = loadCss()

function findRules(predicate) {
  const matches = []
  css.walkRules(rule => {
    if (predicate(rule)) matches.push(rule)
  })
  return matches
}

function declMap(rules) {
  const result = {}
  for (const rule of rules) {
    rule.walkDecls(d => { result[d.prop] = d.value })
  }
  return result
}

function isDefaultScrollbarRule(rule) {
  return (
    rule.selector.includes('::-webkit-scrollbar') &&
    !rule.selector.includes('.custom-scrollbar') &&
    !rule.selector.includes('.inventory-currency-scrollbar') &&
    !rule.selector.includes('.nav-scrollbar')
  )
}

test('default slim scrollbar rules exist for main window and exclude overlays', () => {
  const defaultRules = findRules(isDefaultScrollbarRule)
  assert.ok(defaultRules.length >= 5, 'expected default ::-webkit-scrollbar rules in src/index.css')

  for (const rule of defaultRules) {
    for (const part of rule.selector.split(',')) {
      assert.match(part.trim(), /html:not\(\.is-overlay\)/, `default rule must exclude overlays: ${part}`)
    }
  }

  const baseBar = declMap(defaultRules.filter(r => r.selector.endsWith('::-webkit-scrollbar') && !r.selector.includes('main')))
  assert.equal(baseBar.height, '8px')
  assert.equal(baseBar.width, '8px')

  const mainBar = declMap(defaultRules.filter(r => r.selector.endsWith('::-webkit-scrollbar') && r.selector.includes('main')))
  assert.equal(mainBar.width, '12px')

  const track = declMap(defaultRules.filter(r => r.selector.endsWith('::-webkit-scrollbar-track')))
  assert.equal(track.background, 'transparent')

  const thumb = declMap(defaultRules.filter(r => r.selector.endsWith('::-webkit-scrollbar-thumb')))
  assert.equal(thumb.background, 'rgba(var(--color-accent-rgb), 0.35)')
  assert.equal(thumb['border-radius'], '10px')

  const corner = declMap(defaultRules.filter(r => r.selector.endsWith('::-webkit-scrollbar-corner')))
  assert.equal(corner.background, 'transparent')

  const thumbHover = declMap(defaultRules.filter(r => r.selector.endsWith('::-webkit-scrollbar-thumb:hover')))
  assert.equal(thumbHover.background, 'rgba(var(--color-accent-rgb), 0.7)')
})

// Tailwind 4 moves the class rules above the default rules in the file, so order no longer decides
// who wins. The default rules are wrapped in :where() (lowest specificity), so a class rule always wins.
test('special-case scrollbar rules remain intact and always beat the default rules', () => {
  const defaultRules = findRules(isDefaultScrollbarRule)
  assert.ok(defaultRules.length > 0, 'default scrollbar rules must exist')
  for (const rule of defaultRules) {
    for (const part of rule.selector.split(',')) {
      assert.match(part.trim(), /^:where\(/, `default rule must keep zero specificity: ${part}`)
    }
  }

  for (const cls of ['.custom-scrollbar', '.inventory-currency-scrollbar', '.nav-scrollbar']) {
    const classRules = findRules(r => r.selector.includes(cls) && r.selector.includes('::-webkit-scrollbar'))
    assert.ok(classRules.length > 0, `expected ${cls} scrollbar rules`)
  }
})

test('no scrollbar-width or scrollbar-color declarations appear in src/index.css', () => {
  const forbidden = []
  css.walkDecls(decl => {
    if (decl.prop === 'scrollbar-width' || decl.prop === 'scrollbar-color') {
      forbidden.push(`${decl.prop}: ${decl.value}`)
    }
  })
  assert.equal(forbidden.length, 0, 'forbidden properties found: ' + forbidden.join(', '))
})

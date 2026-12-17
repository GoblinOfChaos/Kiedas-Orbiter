import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const checks = readFileSync('scripts/headless/real-app-check.mjs', 'utf8')
const inventory = readFileSync('src/screens/Inventory.jsx', 'utf8')

test('scroll away allows row measurement drift but catches a return to the item', () => {
  const section = checks.split("async 'item-panels'()")[1].split("async 'riven-panel'()")[0]
  assert.match(section, /Math\.abs\(after - moved\.before\) < Math\.abs\(moved\.moved - moved\.before\) \/ 2/)
  assert.doesNotMatch(section, /Math\.abs\(after - moved\.moved\) > 5/)
  const jumps = (before, moved, after) => Math.abs(after - before) < Math.abs(moved - before) / 2
  assert.equal(jumps(2210, 0, 0), false)
  assert.equal(jumps(282, 697017, 697092), false)
  assert.equal(jumps(336, 21704, 21854), false)
  assert.equal(jumps(8, 21704, 8), true)
})

test('item panel check covers the closing rule and explains refresh coverage', () => {
  const section = checks.split("async 'item-panels'()")[1].split("async 'riven-panel'()")[0]
  for (const phrase of ['closing rule: empty click closes: ok', 'closing rule: inside click stays open: ok', 'closing rule: Escape in search box stays open: ok', 'closing rule: Escape after blur closes: ok', 'No event found that reloads the acquisition lists']) {
    assert.ok(section.includes(phrase), phrase)
  }
})

test('Inventory width constants occur once above the component', () => {
  const component = inventory.search(/(?:export default )?function Inventory\s*\(/)
  assert.ok(component > 0, 'Inventory component found')
  for (const name of ['PRIME_SETS_WIDE_MIN_LIST_WIDTH', 'PRIME_SETS_NARROW_MIN_LIST_WIDTH', 'AYATAN_WIDE_MIN_LIST_WIDTH']) {
    const declarations = [...inventory.matchAll(new RegExp(`^[ \\t]*const ${name} =`, 'gm'))]
    assert.equal(declarations.length, 1, `${name} declared once`)
    assert.ok(declarations[0].index < component, `${name} declared above component`)
    assert.ok(declarations[0][0].startsWith('const '), `${name} at module level`)
  }
})

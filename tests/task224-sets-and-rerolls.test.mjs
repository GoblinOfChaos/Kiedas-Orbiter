import test from 'node:test'
import assert from 'node:assert/strict'
import { countPossibleSets } from '../src/lib/primeSetParts.js'
import { parseRivenOcr } from '../src/lib/rivenOcrI18n.js'

test('sets possible is limited by the scarcest part', () => {
  const parts = [
    { quantity: 3, need: 1, isBlueprint: true },
    { quantity: 1, need: 1 },
    { quantity: 1, need: 1 },
  ]
  assert.equal(countPossibleSets(parts), 1)
})
test('sets possible respects the need per part', () => {
  assert.equal(countPossibleSets([{ quantity: 4, need: 2 }, { quantity: 3, need: 1 }]), 2)
  assert.equal(countPossibleSets([{ quantity: 1, crafted: 2, need: 1 }]), 2)
})
test('a bare number does not overwrite a labelled reroll count', () => {
  const p = parseRivenOcr('Rerolls 3|18|Soma|+90% Damage')
  assert.equal(p.rolls, 3)
})
test('a bare number still counts when nothing else gives rerolls', () => {
  const p = parseRivenOcr('Soma|5|+90% Damage')
  assert.equal(p.rolls, 5)
})

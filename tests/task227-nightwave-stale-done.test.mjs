import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isNightwaveDone } from '../src/lib/nightwaveDone.js'

test('a challenge already full the first time it is seen is not done', () => {
  assert.equal(isNightwaveDone({ id: 'a', isCompleted: true }, 150, 150, true, {}), false)
})
test('a challenge seen below its goal that then reaches it is done', () => {
  assert.equal(isNightwaveDone({ id: 'a' }, 150, 150, true, { a: true }), true)
  assert.equal(isNightwaveDone({ id: 'a' }, 100, 150, true, { a: true }), false)
})
test('the dashboard no longer trusts the parser flag', () => {
  const s = readFileSync(new URL('../src/screens/Dashboard.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(s, /c\.isCompleted/)
})

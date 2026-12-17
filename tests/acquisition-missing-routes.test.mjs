import test from 'node:test'
import assert from 'node:assert/strict'
import { addMissingRoutes, MISSING_ROUTES } from '../src/lib/missingRoutes/index.js'

test('1. a saved route is added once, and a row with the same words is not repeated', () => {
  MISSING_ROUTES.set('/Lotus/Test/Item', [{ type: 'non-drop', text: 'Sold by Test Vendor for 10 Platinum.', source: 'x' }])
  const added = addMissingRoutes('/Lotus/Test/Item', [{ type: 'drop', text: 'Dropped by Grineer.' }])
  assert.equal(added.length, 2)
  assert.equal(added[1].text, 'Sold by Test Vendor for 10 Platinum.')
  const again = addMissingRoutes('/Lotus/Test/Item', [{ type: 'non-drop', text: 'It is sold by test vendor for 10 platinum.' }])
  assert.equal(again.length, 1)
  assert.equal(addMissingRoutes('/Lotus/Other', [{ text: 'a' }]).length, 1)
  MISSING_ROUTES.delete('/Lotus/Test/Item')
})

test('2. every saved route names a real game path, has text and a source', () => {
  for (const [path, rows] of MISSING_ROUTES) {
    assert.match(path, /^\/Lotus\//, 'bad path ' + path)
    for (const row of rows) {
      assert.ok(row.text && row.text.length > 10, 'empty text for ' + path)
      assert.ok(row.source, 'no source for ' + path)
    }
  }
})

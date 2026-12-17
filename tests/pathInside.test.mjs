import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isInside } from '../src/lib/pathInside.js'

test('only accepts paths within the allowed folder', () => {
  assert.equal(isInside('/data/cards/image.png', '/data'), true)
  assert.equal(isInside('/data', '/data'), true)
  assert.equal(isInside('/data-evil/file', '/data'), false)
  assert.equal(isInside('/data/../etc/hostname', '/data'), false)
  assert.equal(isInside('/etc/hostname', '/data'), false)
  assert.equal(isInside('C:\\data\\cards\\.\\image.png', 'C:\\data'), true)
  assert.equal(isInside('/data//cards/../image.png', '/data/'), true)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { sourceAgeWarnings, SOURCE_IDS } from '../../src/lib/sourceAgeWarnings.js'

const now = Date.parse('2026-12-16T12:00:00Z')
const DAY = 86_400

test('sources refreshed within 2 days give no warning', () => {
  assert.deepEqual(sourceAgeWarnings({ 'fan-drops': DAY, 'browse-wf': 2 * DAY - 60 }, now), [])
})

test('a source more than 2 days old is named with the date it last refreshed', () => {
  assert.deepEqual(sourceAgeWarnings({ 'fan-items': 3 * DAY, 'fan-drops': DAY }, now), [{ source: 'fan-items', since: '2026-12-13' }])
})

test('a source with no saved copy yet (first start offline) gives no warning', () => {
  assert.deepEqual(sourceAgeWarnings({ 'browse-wf': null, varzia: undefined }, now), [])
  assert.deepEqual(sourceAgeWarnings(null, now), [])
})

test('warnings come in a fixed order and unknown names are ignored', () => {
  const ages = Object.fromEntries([...SOURCE_IDS].reverse().map((id) => [id, 5 * DAY]))
  ages['something-else'] = 9 * DAY
  assert.deepEqual(sourceAgeWarnings(ages, now).map((w) => w.source), SOURCE_IDS)
})

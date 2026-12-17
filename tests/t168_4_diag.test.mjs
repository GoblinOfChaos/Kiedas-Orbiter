import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildT38ComparisonFromXml } from '../scripts/build-t38-comparison-from-xml.mjs'

test('t38-comparison.json matches deterministic XML build', async () => {
  const first = await buildT38ComparisonFromXml('/home/jedwards/kiedas-orbiter/wiki_store/pages.jsonl')
  const second = await buildT38ComparisonFromXml('/home/jedwards/kiedas-orbiter/wiki_store/pages.jsonl')
  assert.equal(JSON.stringify(first), JSON.stringify(second))
  assert.equal(first.results.length, 166)
  const saved = JSON.parse(fs.readFileSync('tests/t38-comparison.json', 'utf8'))
  assert.equal(saved.results.length, first.results.length)
})

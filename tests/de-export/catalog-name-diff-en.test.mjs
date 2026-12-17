import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { runNameDiff } from './catalog-name-diff-lib.mjs'

test('English names against available official files', async () => {
  const result = await runNameDiff({ locale: 'en' })
  const dir = new URL('../evidence/task103/', import.meta.url)
  for (const [name, rows] of Object.entries({ full: result.full, mismatches: result.mismatches, unverified: result.unverified, explained: result.explained, 'unexplained': result.real })) {
    fs.writeFileSync(new URL(`en-${name}.json`, dir), JSON.stringify(rows) + '\n')
  }
  console.log(JSON.stringify({ rows: result.rows, verified: result.rows - result.unverified.length, unverified: result.unverified.length, mismatches: result.mismatches.length, unexplained: result.real.length, first: result.real.slice(0, 5) }))
  assert.ok(result.rows > 5000)
  assert.equal(result.real.length, 0, 'First five unexplained: ' + JSON.stringify(result.real.slice(0, 5)))
})

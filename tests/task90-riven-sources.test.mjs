import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('Riven descriptions name their actual sellers', () => {
  const text = fs.readFileSync('src/lib/acquisitionData.js', 'utf8')
  assert.match(text, /"archgun riven mod": "Purchased from Arbitration Honors for 35 Vitus Essence\."/)
  assert.match(text, /"companion weapon riven mod": "Purchased from Cephalon Simaris for 100,000 Standing\. Purchased from Acrithis in Duviri for 20 Pathos Clamps/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'
import { cleanStatName, pricerKeyToGradeStat } from '../../src/lib/rivenOcrI18n.js'

test('Heavy Attack Efficiency is recognized for pricing', () => {
  assert.equal(cleanStatName('Heavy Attack Efficiency', new Map()), 'channeling_efficiency')
})

test('the grading name remains Combo Efficiency', () => {
  assert.equal(pricerKeyToGradeStat('channeling_efficiency', 'melee'), 'Combo Efficiency')
})

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const inv = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
const harness = await loadRealHarness({ dataDir, locale: 'en' })
const parsed = parseInventory(inv, harness.exportsBundle, harness.dict, 'en', null)
const matches = (parsed.rivens || []).filter((r) => !r.is_challenge && (r.stats || []).some((s) => s.statKey === 'Combo Efficiency'))

test('the real save contains unveiled Rivens with Combo Efficiency', () => {
  assert.ok(matches.length > 0, 'expected at least one matching Riven in the real save')
})

for (const r of matches) {
  test(`${r.name} displayed Combo Efficiency stat can be priced`, () => {
    const stat = r.stats.find((s) => s.statKey === 'Combo Efficiency')
    assert.ok(cleanStatName(stat.tag, new Map()), `${r.name}: unrecognized displayed name ${stat.tag}`)
  })
}

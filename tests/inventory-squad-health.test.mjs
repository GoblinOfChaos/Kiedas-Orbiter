import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const harness = await loadRealHarness({ dataDir, locale: 'en' })
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const parsed = parseInventory(JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8')), harness.exportsBundle, harness.dict, 'en', null)

test('Squad Health Restore (Small) is listed once, using the record the Foundry recipe builds', () => {
  const rows = parsed.consumables_catalog.filter((i) => i.name === 'Squad Health Restore (Small)')
  assert.equal(rows.length, 1)
  assert.ok(rows[0].unique_name.endsWith('TeamHealTotem'), "wrong record")
})

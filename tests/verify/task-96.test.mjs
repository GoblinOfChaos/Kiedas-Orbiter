// TASK-96: the Drifter's copies of six Duviri melee weapons must not count as unmastered.
// Runs the real inventory parser on the player's saved inventory (read only) and checks the behaviour, not the source text.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'
import { awardsMastery } from '../../src/lib/masteryState.js'

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR

test('the six Drifter copies are labelled and never award or require mastery', async () => {
  const inv = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
  const h = await loadRealHarness({ dataDir, locale: 'en' })
  const parsed = parseInventory(inv, h.exportsBundle, h.dict, 'en', null)
  const copies = parsed.all.filter((item) => item.drifter_version)
  assert.equal(copies.length, 6, 'six Drifter copies expected, got ' + copies.length)
  for (const item of copies) {
    assert.match(item.name, /\(Drifter\)$/, item.name + ' is labelled as the Drifter copy')
    assert.equal(item.masterable, false, item.name + ' is not masterable')
    assert.equal(awardsMastery(item), false, item.name + ' does not award mastery')
  }
  const unmastered = parsed.all.filter((item) => awardsMastery(item) && !item.mastered).map((item) => item.name)
  const leaked = unmastered.filter((name) => /\(Drifter\)$/.test(name))
  assert.equal(leaked.length, 0, 'Drifter copies shown as unmastered: ' + JSON.stringify(leaked.slice(0, 5)))
})

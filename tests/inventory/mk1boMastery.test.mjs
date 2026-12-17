import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

// TASK-97: an old report saw an owned Mk1-Bo with no XP and no XPInfo entry.
// Ground truth is the save's XPInfo: if the game recorded XP for MK1Bo, the
// parsed inventory must mark that weapon mastered. Pin that relationship on
// the real save (structural - never asserts the user's numbers).
const inventoryFile = path.join(DEFAULT_DATA_DIR, 'user/inventory.json')
const haveRealData = fs.existsSync(inventoryFile) && fs.existsSync(path.join(DEFAULT_DATA_DIR, 'export'))

const MK1BO = '/Lotus/Weapons/MK1Series/MK1Bo'

test('real save: an XPInfo entry for MK1Bo implies the parsed weapon is mastered', { skip: !haveRealData }, async () => {
  const { exportsBundle, dict, repo } = await loadRealHarness({ locale: 'en' })
  const { parseInventory } = await import(path.join(repo, 'src/lib/inventoryParser.js'))
  const raw = JSON.parse(fs.readFileSync(inventoryFile, 'utf8'))
  const inv = parseInventory(raw, exportsBundle, dict, 'en', null)

  const xpEntry = (raw.XPInfo || []).find((e) => e?.ItemType === MK1BO)
  const row = (inv.melee || []).find((m) => m.unique_name === MK1BO)
  assert.ok(row, 'Mk1-Bo must appear in the parsed melee list (the save owns/owned it)')
  if (xpEntry && Number(xpEntry.XP) > 0) {
    assert.equal(row.mastered, true, 'XPInfo records XP for MK1Bo, so the app must show it mastered')
    assert.ok((row.mastery_xp || 0) > 0)
  } else {
    // no XP recorded -> an unfinished weapon, not a parser bug
    assert.equal(row.mastered, false)
  }
})

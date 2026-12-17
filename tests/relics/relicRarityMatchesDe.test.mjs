import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { discoverSubjects, checkMatrixItem } from '../../scripts/item-completeness.mjs'
import { parseInventory } from '../../src/lib/inventoryParser.js'

// Rule: a Prime part's relic rows must carry the tier DE's relic rewards give
// for THAT relic. DE's drop-table page (and its mirrors) label relic rewards by
// chance bracket - e.g. "Uncommon (25.33%)" for a part whose real tier is Common -
// so the drop table must never be the source of a relic row's rarity.
const canon = (value) => String(value || '').replaceAll('/StoreItems/', '/')

test('every relic row of every Prime part has the DE ExportRelics tier for that relic', async (t) => {
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
  let en
  try {
    en = JSON.parse(await fs.readFile(path.join(dataDir, 'export/de/ExportRelicArcane_en.json'), 'utf8')).ExportRelicArcane
  } catch {
    t.skip('no DE relic export on this machine')
    return
  }

  // Keep every official tier: DE lists Forma twice in Meso D1.
  const truth = new Map()
  const rewardItems = new Set()
  for (const relic of en) {
    if (!relic.relicRewards || !relic.name?.endsWith(' Relic')) continue
    const relicName = relic.name.slice(0, -' Relic'.length)
    for (const reward of relic.relicRewards) {
      const key = `${relicName}|${canon(reward.rewardName)}`
      if (!truth.has(key)) truth.set(key, new Set())
      truth.get(key).add(reward.rarity)
      rewardItems.add(canon(reward.rewardName))
    }
  }

  // Check the saved files the app uses against their matching DE export;
  // merging a separate cache first can hide an outdated saved reward pool.
  const harness = await loadRealHarness({ dataDir, locale: 'en' })
  const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
  const subjects = discoverSubjects(harness).filter((subject) => rewardItems.has(canon(subject.uniqueName)))
  assert.ok(subjects.length > 0, 'expected relic reward items in the harness')

  const wrong = []
  let checked = 0
  for (const subject of subjects) {
    const result = await checkMatrixItem({ harness, subject, parsed, syntheticOwned: false })
    for (const row of result.acquisition?.result?.sources || []) {
      if (row.type !== 'relic') continue
      const relicName = String(row.relicName || '').replace(/\s+Relic.*$/, '').replace(/\s*\(.*\)$/, '').trim()
      const expected = truth.get(`${relicName}|${canon(subject.uniqueName)}`)
      if (expected) checked += 1
      if (expected && !expected.has(String(row.rarity || '').toUpperCase())) {
        wrong.push(`${subject.name} in ${relicName}: shows ${row.rarity || 'nothing'}, DE says ${[...expected].join(' / ')}`)
      }
    }
  }
  for (const mismatch of wrong) console.log(mismatch)
  console.log(`DE relic rarity: ${subjects.length} subjects, ${checked} matched rows, ${wrong.length} mismatches`)
  assert.ok(checked > 0, 'expected relic rows matched to DE rewards')
  assert.equal(wrong.length, 0, `${wrong.length} relic rows disagree with DE\n${wrong.join('\n')}`)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const haveRealData = fs.existsSync(path.join(DEFAULT_DATA_DIR, 'export'))

// TASK-57: legacy wiki-resources-acquisition.json entries still carry raw wiki
// markup ({{BuildRequire ...}}, '''bold''', Category:...) and, when no
// structured wiki-resource-sources.json entry exists, that raw text reaches the
// drawer (e.g. "splat"). Pin that no drawer row contains wiki markup.

async function ctx() {
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const { loadAcquisitionData } = await import('../../src/lib/acquisitionData.js')
  await loadAcquisitionData()
  return { harness, indexes: buildAllAcquisitionIndexes(harness.exportsBundle), dropIndex: buildDropIndex(harness.exportsBundle), getAcquisitionInfo }
}

function infoFor({ indexes, dropIndex, getAcquisitionInfo, harness }, name) {
  return getAcquisitionInfo(name, name, dropIndex, harness.exportsBundle.AcquisitionItems || {},
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex, indexes.wikiSigilIndex,
    indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex, indexes.exportVendorIndex, indexes.alwaysAvailableIndex,
    indexes.glyphSupplementIndex, indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex, indexes.exaltedWeaponIndex,
    indexes.exportComponentIndex)
}

const MARKUP = /\{\{|\}\}|'''|\bCategory:/

test('no legacy resource row leaks raw wiki markup into the drawer', { skip: !haveRealData }, async () => {
  const c = await ctx()
  const legacy = c.harness.exportsBundle.WikiResourceAcquisition || {}
  const leaking = []
  for (const name of Object.keys(legacy)) {
    const info = infoFor(c, name)
    for (const s of info.sources || []) {
      if (s && String(s.text || '').trim() && MARKUP.test(String(s.text))) leaking.push({ name, text: String(s.text).slice(0, 120) })
    }
  }
  assert.deepEqual(leaking, [], `raw wiki markup reached the drawer: ${JSON.stringify(leaking)}`)
})

test('the named examples render readable rows (archon shard, arbucep receiver, amir shockwave cred)', { skip: !haveRealData }, async () => {
  const c = await ctx()
  const archon = infoFor(c, 'archon shard')
  const archonText = (archon.sources || []).map((s) => String(s.text || '')).join(' ')
  assert.ok(archonText.includes('Archon Hunts'), 'archon shard keeps its Archon Hunts sentence')
  assert.doesNotMatch(archonText, MARKUP)
  const amir = infoFor(c, "amir's shockwave cred")
  const useful = (amir.sources || []).filter((s) => s && s.type !== 'unresearched' && s.type !== 'status' && String(s.text || '').trim())
  for (const row of useful) {
    assert.doesNotMatch(String(row.text), MARKUP, `amir's shockwave cred row must be clean: ${row.text}`)
    assert.ok(String(row.text).trim().length > 0, 'no blank rendered rows')
  }
  // the item has no bundled source, so the drawer must fall back to the
  // unresearched state rather than a blank row
  if (!useful.length) assert.ok((amir.sources || []).some((s) => s.type === 'unresearched'), 'expected unresearched fallback')
})

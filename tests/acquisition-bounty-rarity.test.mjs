// TASK-166: every item-panel line "<Bounty> Lvl A-B Stage(s) N, <Rotation>, Nx — place — <Rarity>" must name a rarity
// the game's own bounty table gives that item at that level, rotation and stage.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const { discoverSubjects } = await import('../scripts/item-completeness.mjs')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)
const subjects = discoverSubjects(harness)

const dataDir = process.env.PREVIEW_DATA_DIR || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data')
const game = JSON.parse(fs.readFileSync(path.join(dataDir, 'export', 'DropsAll.json'), 'utf8'))
const norm = (n) => String(n).trim().replace(/^[\d,]+x\s+/i, '').toLowerCase()
const stageNums = (t) => new Set(String(t || '').replace(/of\s+\d+/gi, '').match(/\d+/g) || [])

const table = new Map() // kind|lo|hi|rotation|item -> [{rarity, stage}]
for (const [key, kind] of [['cetusBountyRewards', 'cetus'], ['solarisBountyRewards', 'vallis'], ['deimosRewards', 'deimos']]) {
  for (const b of game[key] || []) {
    const m = String(b.bountyLevel || '').match(/Level (\d+)\s*-\s*(\d+)/)
    if (!m) continue
    for (const [rot, items] of Object.entries(b.rewards || {})) {
      for (const it of items) {
        const k = [kind, m[1], m[2], rot, norm(it.itemName)].join('|')
        if (!table.has(k)) table.set(k, [])
        table.get(k).push({ rarity: it.rarity, stage: it.stage })
      }
    }
  }
}

test('bounty lines name a rarity the game gives for that stage', () => {
  const line = /^(.*?)Bounty Lvl (\d+)-(\d+)\s+(.*?),\s*([A-C]),\s*(?:[\d,]+x)?\s*[—-]\s*(.*?)\s*[—-]\s*(Common|Uncommon|Rare|Legendary)\b/
  let checked = 0
  const bad = []
  for (const item of subjects) {
    const r = info.getAcquisitionInfo(
      item.uniqueName, item.name, drops, data.AcquisitionOverrides,
      i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
      i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
      i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
      i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
      i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
      i.exaltedWeaponIndex, i.exportComponentIndex,
    )
    for (const s of r.sources) {
      const t = String(s.text || '').replace(/\n/g, ' ')
      const m = t.match(line)
      if (!m) continue
      const pre = m[1].toLowerCase()
      let kind = 'cetus'
      if (/cetus/.test(pre)) kind = 'cetus'
      else if (/vallis|fortuna/.test(pre) || /solaris/i.test(t.slice(0, 200))) kind = 'vallis'
      else if (/necralisk|cambion|deimos/.test(pre + t.slice(0, 200).toLowerCase())) kind = 'deimos'
      const rows = table.get([kind, m[2], m[3], m[5], norm(item.name)].join('|'))
      if (!rows) continue
      checked++
      const ls = stageNums(m[4])
      const near = rows.filter((x) => { const g = stageNums(x.stage); return !g.size || [...g].some((n) => ls.has(n)) })
      if (!near.some((x) => x.rarity === m[7])) bad.push(item.name + ': ' + t.slice(0, 110))
    }
  }
  assert.ok(checked > 100, 'only ' + checked + ' bounty lines were checked')
  assert.deepEqual([...new Set(bad)].slice(0, 12), [], bad.length + ' bounty lines name the wrong rarity')
})

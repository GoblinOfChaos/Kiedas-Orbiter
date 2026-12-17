// TASK-166: two items carried pasted wiki page text that belongs to other pages (the whole K-Drive page on a K-Drive scrawl;
// the Kavasa collar's vault history). They must show their own routes instead.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const i = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)

function texts(path, name) {
  const r = info.getAcquisitionInfo(
    path, name, drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
    i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
    i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex, i.exportComponentIndex,
  )
  return r.sources.map((s) => String(s.text || s.placeLabel || ''))
}

test('Greedy Milk scrawl shows its research, not the K-Drive page', () => {
  const t = texts('/Lotus/Upgrades/Skins/Hoverboard/HoverboardStickerPromoB', 'GREEDY MILK')
  assert.ok(!t.some((x) => /K-Drive Launcher|Velocipod/i.test(x)), JSON.stringify(t))
  assert.ok(t.some((x) => /Ventkids' Bash Lab/i.test(x)), JSON.stringify(t))
})

test('Kavasa Prime Kubrow Collar shows relics, not vault history', () => {
  const t = texts('/Lotus/Upgrades/Skins/Kubrows/Collars/PrimeKubrowCollarA', 'Kavasa Prime Kubrow Collar')
  assert.ok(!t.some((x) => /Fully-built weapons|Vaulting/i.test(x)), JSON.stringify(t))
  assert.ok(t.some((x) => /Lith|Meso|Neo|Axi/.test(x)), JSON.stringify(t))
})

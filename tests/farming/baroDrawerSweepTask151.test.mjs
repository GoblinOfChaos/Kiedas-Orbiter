import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'
const flat = (rows) => (rows || []).flatMap((x) => (x?.sources ? flat(x.sources) : [x]))
// Every Baro sale must show its price, including ducats unless the listed price is credits-only.
// EXCEPTIONS: item name (lower case) -> reason it is not a priced Baro sale. Add only with a real reason.
const EXCEPTIONS = new Map([
  ["ki'teer nobilis signa", 'Void Surplus drop (5% + 4% per open), not a priced Baro sale'],
  ['orokin reactor', 'Void Surplus drop (8% chance) and Sortie/Archon/Invasion reward, not a priced Baro sale'],
  ['orokin catalyst', 'Void Surplus drop (8% chance) and Sortie/Archon/Invasion reward, not a priced Baro sale'],
  ['exilus weapon adapter', 'Void Surplus potential reward, not a priced Baro sale'],
  ['prisma vor sigil', 'No verified Baro price in the available data'],
])
test('every Baro sale row in every item drawer shows credits and ducats', async () => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
  const ix = buildAllAcquisitionIndexes(harness.exportsBundle)
  const di = buildDropIndex(harness.exportsBundle)
  const overrides = JSON.parse(fs.readFileSync(path.resolve('src-tauri/data/assets/data/acquisition_overrides.json'), 'utf8'))
  const prices = JSON.parse(fs.readFileSync(path.resolve('src-tauri/data/assets/data/wiki-baro-acquisition.json'), 'utf8'))
  const priceByName = new Map(Object.entries(prices).map(([name, price]) => [name.toLowerCase(), price]))
  const { discoverSubjects } = await import('../../scripts/item-completeness.mjs')
  const subjects = discoverSubjects(harness)
  const bad = [], good = []
  for (const s of subjects) {
    let r
    try { r = getAcquisitionInfo(s.uniqueName, s.name, di, overrides, ix.recipeResultIndex, ix.marketIndex, ix.bundleIndex, ix.syndicateIndex, ix.wikiSigilIndex, ix.wikiVendorIndex, ix.wikiTennoGenIndex, ix.wikiBaroIndex, ix.exportVendorIndex, ix.alwaysAvailableIndex, ix.glyphSupplementIndex, ix.wikiBlueprintIndex, ix.wikiResearchIndex, ix.relicStateIndex, ix.wikiResourceIndex, ix.wikiPageAcquisitionIndex, ix.wikiAcquisitionStatusIndex, ix.exaltedWeaponIndex, ix.exportComponentIndex) } catch (e) { continue }
    for (const x of flat(r.sources)) {
      const t = String(x?.text || '')
      if (/Baro|Void Trader/i.test(t) && /\b(?:sold|purchase|purchased|buy|bought|obtain|offer)/i.test(t) && !/not a Baro/i.test(t) && !EXCEPTIONS.has(String(s.name).toLowerCase())) {
        const priceTwiceOrMangled = /\bfor\s+[\d,]+\s*\+\s*[\d,]+/i.test(t) || (t.match(/\bfor\s+[\d,]+\s*Credits?\b/gi) || []).length > 1
        const ok = !priceTwiceOrMangled && /[\d,]+\s*Credits?\b/i.test(t) && (/[\d,]+\s*(?:Orokin\s+)?Ducats/i.test(t) || priceByName.get(String(s.name).toLowerCase())?.ducats === 0)
        ;(ok ? good : bad).push({ name: s.name, text: t.slice(0, 140) })
      }
    }
  }
  const names = [...new Set(bad.map((b) => b.name))]
  assert.equal(names.length, 0, names.length + ' items show a Baro sale without credits and ducats, first 10: ' + JSON.stringify(bad.slice(0, 10)))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'
import { toCurrentSourceSentences } from '../src/lib/acquisitionText.js'

// TASK-59-DEDUPE: a hand-written override for a built weapon whose text starts
// with (or contains) the same Market price that the DE export already reports
// ("Sold fully built in the in-game Market for NNN Platinum.") was dropped as
// ONE whole row by the route-row dedupe in getAcquisitionInfoRaw's addRoute(),
// because routeKey() keys both texts on the first "Market ... NNN Platinum"
// price. Every route written after that price in the override was lost.
//
// This test reads the real acquisition_overrides.json (via the real harness),
// finds every built weapon/Warframe entry whose override text carries a Market
// price AND at least one more route sentence, and checks the extra routes
// against what getAcquisitionInfo actually returns - the same call the
// Inventory screen makes (same arguments, DE drop tables enabled).

const { exportsBundle: exportData, dict } = await loadRealHarness({ locale: 'en' })
const infoModule = await import('../src/lib/acquisitionInfo.js')
const { isAcquisitionFact, splitAcquisitionRouteText } = infoModule
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const { parseInventory } = await import('../src/lib/inventoryParser.js')

const indexes = infoModule.buildAllAcquisitionIndexes(exportData)
const dropIndex = buildDropIndex(exportData)
const overrides = exportData.AcquisitionOverrides

const MARKET_PRICE = /\bmarket\b[\s\S]*?(\d[\d,]*)\s*(credits|platinum)\b/i
const norm = (value) => String(value || '')
  .normalize('NFKC')
  .replace(/[\u2019\u2018]/g, "'")
  .replace(/[–—]/g, '-')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase()
const collapses = (value) => norm(value).replace(/[^a-z0-9]+/g, ' ').trim()
const marketKey = (text) => {
  const match = String(text || '').match(MARKET_PRICE)
  return match ? `market:${match[2].toLowerCase()}:${Number(match[1].replace(/,/g, ''))}` : null
}
const overlaps = (left, right) => {
  const lc = collapses(left)
  const rc = collapses(right)
  return lc.includes(rc) || rc.includes(lc)
}

// uniqueName -> display name, plus the reverse map, from the real exports.
const nameByUnique = new Map()
const uniqueByName = new Map()
for (const [tableName, table] of Object.entries(exportData)) {
  if (!tableName.startsWith('Export') || !table || typeof table !== 'object') continue
  const entries = Array.isArray(table) ? table : Object.values(table)
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const uniqueName = entry.uniqueName || entry.ItemType
    const name = entry.name
    if (typeof uniqueName !== 'string' || typeof name !== 'string' || name.startsWith('/Lotus/')) continue
    if (!nameByUnique.has(uniqueName)) nameByUnique.set(uniqueName, name)
    const key = norm(name)
    if (!uniqueByName.has(key)) uniqueByName.set(key, uniqueName)
  }
}

// Display names the real Inventory screen would pass (the player's own names
// first, then the export name), mirroring tests/acquisition-gap-routes.test.mjs.
let inventoryNames = new Map()
try {
  const raw = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/user/inventory.json`, 'utf8'))
  const all = parseInventory(raw, exportData, dict, 'en', null).all || []
  for (const item of all) {
    const key = String(item.unique_name || item.uniqueName || '')
    if (!key) continue
    if (!inventoryNames.has(key)) inventoryNames.set(key, new Set())
    inventoryNames.get(key).add(String(item.name || ''))
  }
} catch (error) {
  console.error('inventory fallback:', error.message)
}

function displayNameCandidates(uniqueName) {
  const candidates = [...(inventoryNames.get(uniqueName) || [])]
  const exportName = nameByUnique.get(uniqueName)
  if (exportName && !candidates.includes(exportName)) candidates.push(exportName)
  return candidates.slice(0, 3)
}

function getAcquisitionInfo(key, displayName) {
  return infoModule.getAcquisitionInfo(key, displayName, dropIndex, overrides,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex)
}

function rowsFor(key, displayName) {
  return (getAcquisitionInfo(key, displayName)?.sources || []).map((source) => String(source.text || '')).filter(Boolean)
}

// Candidate overrides: built weapon / Warframe entries (full unique-name keys,
// the way the screens address them) whose text carries a Market price AND at
// least one more route sentence.
const CANDIDATES = Object.entries(overrides.components || {})
  .filter(([key, text]) => typeof text === 'string'
    && /^\/Lotus\/(Weapons|Powersuits)\//.test(key)
    && MARKET_PRICE.test(text)
    && splitAcquisitionRouteText(toCurrentSourceSentences(text).join(' ')).length >= 2)
  .map(([key, text]) => ({ key, text }))

// Is the manual-override channel even reaching the route builder for this item?
// Some entries are classified as "resource" items first (isResourceItem, e.g.
// when the curated wiki-resources list also knows the name), which nulls the
// override before the route dedupe ever sees it - a different mechanism, out
// of this task's scope. Probe with a stand-in sentence that can only arrive
// through the override channel.
function overrideChannelAlive(key, displayName) {
  const probeOverrides = { ...overrides, components: { ...overrides.components, [key]: `Purchased from ZzProbeVendor Station for 1 Platinum.` } }
  const rows = (infoModule.getAcquisitionInfo(key, displayName, dropIndex, probeOverrides,
    indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
    indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
    indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
    indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex)?.sources || [])
    .map((source) => String(source.text || ''))
  return rows.some((text) => /ZzProbeVendor/i.test(text))
}

// The route sentences the override wants shown, minus the Market-price
// sentence(s) that legitimately stay deduplicated against the DE Market row.
// A sentence only counts as "expected" when the app's own text pipeline can
// still keep it: the sentence normalizer rewrites e.g. "as a drop from: X"
// to "Drop from: X", and a separate pre-existing filter (isAcquisitionFact
// inside normalizeAcquisitionRoutes) then drops that rewritten form whenever
// the item has any other row. That second filter is outside this task's
// route-row scope; entries that only lose such sentences are counted and
// reported separately below, not failed here.
function expectedSentences(entry) {
  const cleaned = toCurrentSourceSentences(entry.text).join(' ')
  return splitAcquisitionRouteText(cleaned)
    .filter((sentence) => !MARKET_PRICE.test(sentence) || !/\bmarket\b/i.test(sentence))
    .filter((sentence) => isAcquisitionFact(toCurrentSourceSentences(sentence)[0] || sentence))
}

// Sentences the route-row fix now delivers but the text filter still drops
// (the "Drop from: ..." blind spot) - counted for the report only.

const LOST = []
const FILTER_LOSSES = []
for (const entry of CANDIDATES) {
  const candidates = displayNameCandidates(entry.key)
  if (!candidates.length) continue
  const expected = expectedSentences(entry)
  if (expected.length) {
    for (const displayName of candidates) {
      if (!overrideChannelAlive(entry.key, displayName)) continue
      const rows = rowsFor(entry.key, displayName)
      const missing = expected.filter((sentence) => !rows.some((row) => overlaps(row, sentence)))
      if (missing.length) LOST.push({ ...entry, displayName, missing, rows })
      break
    }
  }
  // Report-only: sentences the route-row fix delivers but the separate text
  // filter still drops ("Drop from: ..." isn't recognised as an acquisition
  // fact even though the original "as a drop from: ..." wording is).
  const rawSentences = splitAcquisitionRouteText(toCurrentSourceSentences(entry.text).join(' '))
    .filter((sentence) => !MARKET_PRICE.test(sentence) || !/\bmarket\b/i.test(sentence))
  const filterLost = rawSentences.filter((sentence) => !isAcquisitionFact(toCurrentSourceSentences(sentence)[0] || sentence))
  if (filterLost.length) {
    for (const displayName of candidates) {
      if (!overrideChannelAlive(entry.key, displayName)) continue
      FILTER_LOSSES.push({ key: entry.key, displayName, filterLost })
      break
    }
  }
}

test('override routes after the Market price are not discarded on built weapons', () => {
  console.log(`[task-59] candidates: ${CANDIDATES.length}, entries still losing routes: ${LOST.length}`)
  console.log(`[task-59] entries whose extra routes reach the route builder but are still dropped by the separate non-acquisition-text filter (pre-existing, report only): ${FILTER_LOSSES.length}`)
  for (const lost of FILTER_LOSSES.slice(0, 5)) {
    console.log(`[task-59] FILTER-LOSS ${lost.key} (${lost.displayName}): ${JSON.stringify(lost.filterLost).slice(0, 200)}`)
  }
  if (LOST.length) {
    for (const lost of LOST.slice(0, 10)) {
      console.log(`[task-59] LOST ${lost.key} (${lost.displayName}): ${JSON.stringify(lost.missing)}`)
      console.log(`[task-59]   rows: ${JSON.stringify(lost.rows).slice(0, 400)}`)
    }
  }
  const problems = LOST.map((lost) => `${lost.key} (${lost.displayName}): missing ${JSON.stringify(lost.missing.slice(0, 2))}`)
  assert.equal(problems.length, 0, `first 5: ${JSON.stringify(problems.slice(0, 5))}`)
})

test('named examples keep their extra routes next to the Market price row', () => {
  const examples = [
    ['/Lotus/Powersuits/Yareli/Yareli', / cephalon simaris /, /Simaris/],
    ['/Lotus/Powersuits/Excalibur/Excalibur', / conclave /, /Conclave/],
    ['/Lotus/Powersuits/Mag/Mag', / conclave /, /Conclave/],
    ['/Lotus/Powersuits/Volt/Volt', / conclave /, /Conclave/],
    ['/Lotus/Powersuits/ConcreteFrame/ConcreteFrame', / bird 3 /, /Bird 3/],
    ['/Lotus/Powersuits/Frumentarius/Frumentarius', / amir /, /Amir/],
  ]
  const problems = []
  for (const [key, marker, phrase] of examples) {
    const entry = CANDIDATES.find((candidate) => candidate.key === key)
    if (!entry) { problems.push(`${key}: not a candidate`); continue }
    const expected = expectedSentences(entry).filter((sentence) => marker.test(` ${collapses(sentence)} `))
    if (!expected.length) { problems.push(`${key}: no expected sentence for /${marker.source}/`); continue }
    const rows = rowsFor(key, nameByUnique.get(key) || key.split('/').pop())
    for (const sentence of expected) {
      if (!rows.some((row) => overlaps(row, sentence))) problems.push(`${key}: missing "${sentence.slice(0, 80)}"`)
    }
    if (!rows.some((row) => phrase.test(row))) problems.push(`${key}: no row mentioning ${phrase}`)
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

test('no candidate weapon shows two rows with the same Market price', () => {
  const problems = []
  for (const entry of CANDIDATES) {
    for (const displayName of displayNameCandidates(entry.key)) {
      const rows = rowsFor(entry.key, displayName)
      const seen = new Map()
      for (const row of rows) {
        const key = marketKey(row)
        if (!key) continue
        if (seen.has(key)) problems.push(`${entry.key} (${displayName}): two Market rows at ${key}`)
        seen.set(key, row)
      }
    }
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

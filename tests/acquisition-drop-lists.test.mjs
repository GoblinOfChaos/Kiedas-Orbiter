import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'
import { toCurrentSourceSentences } from '../src/lib/acquisitionText.js'

// TASK-59-FILTER: built weapons/Warframes whose hand-written override (or the
// compact warframe/weapon acquisition table) carries a "Drop from: ..." route
// (rewritten by toCurrentSourceSentences/normalizeRouteSentence from the older
// "as a drop from: ..." wording) followed by bare place rows such as
// "Follie's Hunt (5%)." were dropped wholesale by the separate
// non-acquisition-text filter (filterNonAcquisitionRows,
// src/lib/acquisitionInfo.js), because "Drop from: X" has no ACQUISITION_SIGNAL
// keyword and neither do bare place names - isAcquisitionFact() returned false
// for every row. The same happened to route-table rows (type 'override',
// source 'warframe/weapon acquisition table') such as Quellor's "Galleon
// Commander (Railjack)" and Acceltra's "Demolisher Infested (Ur, Uranus)".
//
// This test reads the real acquisition_overrides.json (via the real harness)
// and calls getAcquisitionInfo exactly the way the screens do (same arguments,
// DE drop tables enabled). It checks:
//   1. five named examples keep their drop route (Oraxia -> Isleweaver,
//      Follie -> Follie's Hunt, Boltor -> The Circuit Tier 6, Quellor -> its
//      Railjack commander line, Acceltra -> Demolisher Infested);
//   2. across every built-weapon/Warframe override candidate, no entry still
//      loses a route because of the non-acquisition-text filter (46 entries
//      before the fix, per the "[task-59] FILTER-LOSS" report of
//      tests/acquisition-dedupe-market.test.mjs).

const { exportsBundle: exportData, dict } = await loadRealHarness({ locale: 'en' })
const infoModule = await import('../src/lib/acquisitionInfo.js')
const { splitAcquisitionRouteText } = infoModule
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
const overlaps = (left, right) => {
  const lc = collapses(left)
  const rc = collapses(right)
  return lc.includes(rc) || rc.includes(lc)
}

// uniqueName -> display name from the real exports.
const nameByUnique = new Map()
for (const [tableName, table] of Object.entries(exportData)) {
  if (!tableName.startsWith('Export') || !table || typeof table !== 'object') continue
  const entries = Array.isArray(table) ? table : Object.values(table)
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const uniqueName = entry.uniqueName || entry.ItemType
    const name = entry.name
    if (typeof uniqueName !== 'string' || typeof name !== 'string' || name.startsWith('/Lotus/')) continue
    if (!nameByUnique.has(uniqueName)) nameByUnique.set(uniqueName, name)
  }
}

// Display names the real Inventory screen would pass (the player's own names
// first, then the export name), mirroring tests/acquisition-dedupe-market.test.mjs.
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
// least one more route sentence - exactly the candidate set of
// tests/acquisition-dedupe-market.test.mjs, whose FILTER-LOSS report lines
// this test turns into assertions.
const CANDIDATES = Object.entries(overrides.components || {})
  .filter(([key, text]) => typeof text === 'string'
    && /^\/Lotus\/(Weapons|Powersuits)\//.test(key)
    && MARKET_PRICE.test(text)
    && splitAcquisitionRouteText(toCurrentSourceSentences(text).join(' ')).length >= 2)
  .map(([key, text]) => ({ key, text }))

// Is the manual-override channel even reaching the route builder for this item?
// Probe with a stand-in sentence that can only arrive through that channel.
function overrideChannelAlive(key, displayName) {
  const probeOverrides = { ...overrides, components: { ...overrides.components, [key]: 'Purchased from ZzProbeVendor Station for 1 Platinum.' } }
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

// Every route sentence the override asks for, minus the Market-price
// sentence(s) that legitimately stay deduplicated against the DE Market row.
function expectedRouteSentences(entry) {
  const cleaned = toCurrentSourceSentences(entry.text).join(' ')
  return splitAcquisitionRouteText(cleaned)
    .filter((sentence) => !MARKET_PRICE.test(sentence) || !/\bmarket\b/i.test(sentence))
}

const fiveExamples = () => [
  { label: 'Oraxia', key: '/Lotus/Powersuits/Oraxia/Oraxia', marker: /Isleweaver/i },
  { label: 'Follie', key: '/Lotus/Powersuits/Inkblot/Inkblot', marker: /Follie's Hunt/i },
  { label: 'Boltor', key: '/Lotus/Weapons/Tenno/Rifle/BoltoRifle', marker: /Tier 6 The Circuit/i },
  { label: 'Quellor', key: '/Lotus/Weapons/Tenno/LongGuns/TnRailjackRifle/RailjackRifleGun', marker: /Galleon Commander|Pyr Captain/i },
  { label: 'Acceltra', key: '/Lotus/Weapons/Tenno/LongGuns/SapientPrimary/SapientPrimaryWeapon', marker: /Demolisher Infested/i },
]

test('named example drop routes survive the non-acquisition text filter', () => {
  const problems = []
  for (const example of fiveExamples()) {
    const { label, key, marker } = example
    if (!key) { problems.push(`${label}: unique name not resolved`); continue }
    const displayName = displayNameCandidates(key)[0] || key.split('/').pop()
    const rows = rowsFor(key, displayName)
    const hit = rows.find((row) => marker.test(row))
    console.log(`[task-59-filter] ${label} (${displayName}) rows: ${JSON.stringify(rows).slice(0, 500)}`)
    if (!hit) {
      // Reconstruct the route-builder rows the filter is throwing away.
      const entry = CANDIDATES.find((candidate) => candidate.key === key)
      const expected = entry ? expectedRouteSentences(entry) : null
      problems.push(`${label}: no row matching /${marker.source}/; rows: ${JSON.stringify(rows.slice(0, 8)).slice(0, 400)}; route-builder rows: ${JSON.stringify(expected)?.slice(0, 300) ?? 'no override (route-table row)'}`)
    }
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

test('no built-weapon candidate still loses a route to the non-acquisition text filter', () => {
  const stillLost = []
  for (const entry of CANDIDATES) {
    const candidates = displayNameCandidates(entry.key)
    const expected = expectedRouteSentences(entry)
    if (!expected.length) continue
    for (const displayName of candidates) {
      if (!overrideChannelAlive(entry.key, displayName)) continue
      const rows = rowsFor(entry.key, displayName)
      const missing = expected.filter((sentence) => !rows.some((row) => overlaps(row, sentence)))
      if (missing.length) stillLost.push({ key: entry.key, displayName, missing, rows })
      break
    }
  }
  console.log(`[task-59-filter] candidates: ${CANDIDATES.length}, entries still losing routes to the text filter: ${stillLost.length}`)
  for (const lost of stillLost.slice(0, 10)) {
    console.log(`[task-59-filter] STILL-LOST ${lost.key} (${lost.displayName}): ${JSON.stringify(lost.missing).slice(0, 250)}`)
  }
  const names = stillLost.map((lost) => `${lost.key} (${lost.displayName})`)
  assert.equal(stillLost.length, 0, `first 10 names still losing routes: ${JSON.stringify(names.slice(0, 10))}`)
})

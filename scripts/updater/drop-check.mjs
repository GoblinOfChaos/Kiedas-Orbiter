#!/usr/bin/env node
// Drop check: compares the official drop page with the fan drop list (checker and
// gap-filler, owner's order 2026-12-16) and names every item only one of them has.
//   node scripts/updater/drop-check.mjs --drop-page HTML [--fan FILE] [--fan-factions FILE] [--out FILE]
// Without --fan / --fan-factions those fan files are downloaded. Exit 0 = the lists agree, 4 = they differ.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FAN_DROP_LIST_URL = 'https://drops.warframestat.us/data/all.slim.json'
export const FAN_FACTIONS_URL = 'https://drops.warframestat.us/data/syndicates.json'

const key = (name) => String(name || '').trim().toLowerCase()

// official: sections from the drop-page reader; fan: rows of { place, item } from the fan list.
// skipPlaces: fan places that are faction purchases (the official page has no such section).
export function compareDropLists(official, fan, { skipPlaces = new Set() } = {}) {
  const officialNames = new Map()
  for (const rows of Object.values(official || {})) for (const row of rows || []) if (row?.item) officialNames.set(key(row.item), row.item.trim())
  const fanNames = new Map()
  for (const row of fan || []) if (row?.item && !skipPlaces.has(row.place)) fanNames.set(key(row.item), row.item.trim())
  const only = (a, b) => [...a].filter(([k]) => !b.has(k)).map(([, name]) => name).sort()
  return {
    onlyOfficial: only(officialNames, fanNames),
    onlyFan: only(fanNames, officialNames),
    shared: [...officialNames.keys()].filter((k) => fanNames.has(k)).length,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
  const page = arg('--drop-page')
  if (!page) { console.error('Usage: drop-check.mjs --drop-page HTML [--fan FILE] [--out FILE]'); process.exit(2) }
  const { parseDropTablesHtml } = await import('../../src/lib/deDropTables/parse.js')
  const parsed = parseDropTablesHtml(await readFile(page, 'utf8'))
  const fanFile = arg('--fan')
  const fan = fanFile ? JSON.parse(await readFile(fanFile, 'utf8')) : await (await fetch(FAN_DROP_LIST_URL)).json()
  const factionsFile = arg('--fan-factions')
  const factions = factionsFile ? JSON.parse(await readFile(factionsFile, 'utf8')) : await (await fetch(FAN_FACTIONS_URL)).json()
  const skipPlaces = new Set(Object.values(factions.syndicates || {}).flat().map((row) => row.place))
  const result = compareDropLists(parsed.sections, fan, { skipPlaces })
  const report = { checkedAt: new Date().toISOString(), unreadSections: parsed.unreadSections || [], newSections: parsed.newSections || [], ...result }
  if (arg('--out')) await writeFile(arg('--out'), JSON.stringify(report, null, 1) + '\n')
  console.log(result.shared + ' items in both lists')
  console.log('Only on the official page (' + result.onlyOfficial.length + '): ' + result.onlyOfficial.slice(0, 20).join(', '))
  console.log('Only in the fan list (' + result.onlyFan.length + '): ' + result.onlyFan.slice(0, 20).join(', '))
  if (report.unreadSections.length) console.log('Parts of the official page not read: ' + report.unreadSections.map((s) => s.section).join(', '))
  process.exit(result.onlyOfficial.length || result.onlyFan.length || report.unreadSections.length ? 4 : 0)
}

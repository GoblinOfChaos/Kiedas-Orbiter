#!/usr/bin/env node
// Builder: turns every entry of a frozen official sample into one prepared
// data file. Every entry gets a place; nothing is dropped.
//   node scripts/updater/build-bundle.mjs --sample DIR --table FILE --out FILE [--hidden-files A,B]
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readHiddenKeys, readJsonLenient } from './loss-report.mjs'
import { norm, placeEntry, learnLabels } from './sorting-table.mjs'

// Whole official lists that hold no items. Any list not named here is items.
export const NOT_ITEM_LISTS = { ExportRegions: 'star chart', ExportManifest: 'pictures' }

export async function readOfficialRecords(sampleDir) {
  const records = []
  for (const file of (await readdir(sampleDir)).sort()) {
    const m = file.match(/^(Export.+?)(?:_[A-Za-z-]+)?\.json$/)
    if (!m) continue
    const value = await readJsonLenient(join(sampleDir, file))
    const lists = Array.isArray(value) ? [[m[1], value]] : Object.entries(value || {}).filter(([, v]) => Array.isArray(v))
    for (const [list, rows] of lists) {
      for (const e of rows) {
        if (typeof e?.uniqueName === 'string') records.push({ category: m[1], list, uniqueName: e.uniqueName, name: typeof e.name === 'string' ? e.name : null, parent: typeof e.parentName === 'string' ? e.parentName : null })
      }
    }
  }
  return records
}

const parentFolder = (key) => norm(key).split('/').slice(0, -1).join('/')

export function buildBundle({ records, table, hiddenKeys, kindRules = [] }) {
  const labels = learnLabels(records, table)
  const entries = []
  const byPlace = {}
  const byRule = {}
  const unsortedByFolder = {}
  for (const r of records) {
    let placed
    if (hiddenKeys.has(norm(r.uniqueName))) placed = { place: 'hidden', rule: 'hidden' }
    else if (NOT_ITEM_LISTS[r.category]) placed = { place: `not-item:${NOT_ITEM_LISTS[r.category]}`, rule: 'not-item' }
    else placed = placeEntry(table, r.uniqueName, { labels, record: r, kindRules })
    entries.push({ ...r, ...placed })
    byPlace[placed.place] = (byPlace[placed.place] || 0) + 1
    byRule[placed.rule] = (byRule[placed.rule] || 0) + 1
    if (placed.place === 'unsorted') {
      const f = parentFolder(r.uniqueName)
      unsortedByFolder[f] = (unsortedByFolder[f] || 0) + 1
    }
  }
  const groups = new Map()
  for (const e of entries) {
    if (e.place !== 'unsorted') continue
    const f = parentFolder(e.uniqueName)
    if (!groups.has(f)) groups.set(f, [])
    groups.get(f).push({ uniqueName: e.uniqueName, name: e.name, category: e.category })
  }
  const unsorted = [...groups].map(([folder, items]) => ({ folder, count: items.length, items })).sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder))
  return { entries, counts: { byPlace, byRule }, unsortedByFolder, unsorted }
}

// Plain report of what is still unsorted, grouped by kind, with a warning
// when the total rises compared with the previous build.
export function unsortedReport(now, before) {
  const total = now.counts.byPlace.unsorted || 0
  const lines = ['## Unsorted new items: ' + total]
  if (before) {
    const was = before.counts.byPlace.unsorted || 0
    if (total > was) lines.push('', 'WARNING: unsorted went up from ' + was + ' to ' + total + '.')
    const old = new Set(before.unsorted.map((g) => g.folder))
    for (const g of now.unsorted) if (!old.has(g.folder)) lines.push('New group: ' + g.folder + ' (' + g.count + ')')
  }
  lines.push('', 'Each group can be decided once for every item of its kind: show it on a named screen, or hide it.', '')
  for (const g of now.unsorted) {
    const names = g.items.slice(0, 5).map((i) => i.name || i.uniqueName).join(', ')
    lines.push('- ' + g.folder + ' (' + g.count + '): ' + names + (g.count > 5 ? ', ...' : ''))
  }
  return lines.join('\n') + '\n'
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback }
  const sample = arg('--sample'); const tableFile = arg('--table'); const out = arg('--out')
  if (!sample || !tableFile || !out) { console.error('Usage: build-bundle.mjs --sample DIR --table FILE --out FILE [--hidden-files A,B] [--kind-rules FILE] [--previous BUNDLE] [--report FILE] [--unsorted-out FILE]'); process.exit(2) }
  const { table } = JSON.parse(await readFile(tableFile, 'utf8'))
  const hiddenKeys = await readHiddenKeys(arg('--hidden-files', '').split(',').filter(Boolean))
  const kindRulesFile = arg('--kind-rules')
  const kindRules = kindRulesFile ? JSON.parse(await readFile(kindRulesFile, 'utf8')).rules : []
  const records = await readOfficialRecords(sample)
  const bundle = buildBundle({ records, table, hiddenKeys, kindRules })
  if (bundle.entries.length !== records.length) throw new Error('entries were dropped')
  const builtAt = new Date().toISOString()
  await writeFile(out, JSON.stringify({ builtAt, sample, ...bundle }) + '\n')
  const previousFile = arg('--previous')
  const previous = previousFile ? JSON.parse(await readFile(previousFile, 'utf8')) : null
  if (previous && !previous.unsorted) previous.unsorted = Object.entries(previous.unsortedByFolder || {}).map(([folder, count]) => ({ folder, count, items: [] }))
  const reportFile = arg('--report')
  if (reportFile) await writeFile(reportFile, unsortedReport(bundle, previous))
  const unsortedOut = arg('--unsorted-out')
  if (unsortedOut) await writeFile(unsortedOut, JSON.stringify({ builtAt, total: bundle.counts.byPlace.unsorted || 0, groups: bundle.unsorted }, null, 1) + '\n')
  console.log(`${records.length} official entries in, ${bundle.entries.length} placed`)
  console.log('By rule: ' + Object.entries(bundle.counts.byRule).map(([k, v]) => k + ' ' + v).join(', '))
  const folders = Object.entries(bundle.unsortedByFolder).sort((a, b) => b[1] - a[1])
  console.log(`Unsorted: ${bundle.counts.byPlace.unsorted || 0} entries in ${folders.length} folders`)
  for (const [f, n] of folders.slice(0, 40)) console.log('  ' + f + ': ' + n)
}

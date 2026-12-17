#!/usr/bin/env node
// Counts every entry in a frozen official sample by its official ID and
// compares it with the item lists the app reads today, so each later updater
// stage can prove it loses less.
//   node scripts/updater/loss-report.mjs --old DIR --new DIR --app-export DIR --out FILE [--coverage-file FILE] [--hidden-files A,B]
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The picture list is not items; it is reported but kept out of item totals.
const NOT_ITEMS = new Set(['ExportManifest'])
// Same match rule as the daily coverage check: case and /StoreItems/ ignored.
const norm = (key) => key.replaceAll('/StoreItems/', '/').toLowerCase()
const family = (key) => '/' + key.toLowerCase().split('/').filter(Boolean).slice(0, 3).join('/')

export async function readJsonLenient(file) {
  const text = await readFile(file, 'utf8')
  try { return JSON.parse(text) } catch {
    // Official files sometimes carry raw control characters inside text.
    return JSON.parse(text.replace(/[\u0000-\u001f]/g, ' '))
  }
}

function collectUniqueNames(value, into) {
  const lists = Array.isArray(value) ? [value] : Object.values(value || {}).filter(Array.isArray)
  for (const list of lists) for (const e of list) if (typeof e?.uniqueName === 'string') into.add(e.uniqueName)
}

export async function readOfficialEntries(sampleDir) {
  const out = new Map()
  for (const name of (await readdir(sampleDir)).sort()) {
    const m = name.match(/^(Export.+?)(?:_[A-Za-z-]+)?\.json$/)
    if (!m) continue
    const set = out.get(m[1]) || new Set()
    collectUniqueNames(await readJsonLenient(join(sampleDir, name)), set)
    out.set(m[1], set)
  }
  return out
}

// The lists the app's screens read: Export*.json and WFCD_*.json in the export
// folder itself (the official copies in its de/ subfolder are not read by screens).
export async function readAppKeys(appExportDir) {
  const keys = new Set()
  for (const name of await readdir(appExportDir)) {
    if (!/^(Export|WFCD_).*\.json$/.test(name)) continue
    const value = await readJsonLenient(join(appExportDir, name))
    if (!Array.isArray(value) && value && typeof value === 'object') {
      for (const k of Object.keys(value)) if (k.startsWith('/')) keys.add(k)
    }
    collectUniqueNames(value, keys)
  }
  return keys
}

// The owner's list of items hidden on purpose (each entry decided by the owner).
export async function readHiddenKeys(files) {
  const keys = new Set()
  for (const file of files) {
    let value
    try { value = await readJsonLenient(file) } catch (error) { if (error.code === 'ENOENT') continue; throw error }
    for (const e of value?.items || []) if (typeof e?.uniqueName === 'string') keys.add(norm(e.uniqueName))
  }
  return keys
}

export function compare(official, appKeys, hiddenKeys = new Set()) {
  const have = new Set([...appKeys].map(norm))
  const seen = new Set()
  const totals = { official: 0, inApp: 0, missing: 0, hidden: 0 }
  const perCategory = {}
  const missingByFamily = {}
  for (const [category, names] of official) {
    for (const n of names) seen.add(norm(n))
    const hidden = [...names].filter(n => hiddenKeys.has(norm(n))).sort()
    const missing = [...names].filter(n => !have.has(norm(n)) && !hiddenKeys.has(norm(n))).sort()
    const inApp = [...names].filter(n => have.has(norm(n)) && !hiddenKeys.has(norm(n))).length
    perCategory[category] = { official: names.size, inApp, missing, hidden }
    if (NOT_ITEMS.has(category)) continue
    totals.official += names.size
    totals.inApp += inApp
    totals.missing += missing.length
    totals.hidden += hidden.length
    for (const n of missing) missingByFamily[family(n)] = (missingByFamily[family(n)] || 0) + 1
  }
  const hiddenNotInOfficial = [...hiddenKeys].filter(k => !seen.has(k)).sort()
  return { totals, perCategory, missingByFamily, hiddenNotInOfficial }
}

export function diffSamples(oldOfficial, newOfficial, appKeys) {
  const have = new Set([...appKeys].map(norm))
  const added = []
  const removed = []
  const onlyInOneSample = []
  for (const category of new Set([...oldOfficial.keys(), ...newOfficial.keys()])) {
    const before = oldOfficial.get(category)
    const after = newOfficial.get(category)
    // A whole file missing from one sample says nothing about its entries.
    if (!before || !after) {
      onlyInOneSample.push({ category, in: before ? 'old' : 'new', entries: (before || after).size })
      continue
    }
    for (const n of [...after].sort()) if (!before.has(n)) added.push({ category, uniqueName: n, inApp: have.has(norm(n)) })
    for (const n of [...before].sort()) if (!after.has(n)) removed.push({ category, uniqueName: n })
  }
  return { added, removed, onlyInOneSample }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback }
  const hiddenFiles = (arg('--hidden-files', '') || '').split(',').filter(Boolean)
  const oldDir = arg('--old'); const newDir = arg('--new'); const appDir = arg('--app-export'); const out = arg('--out')
  if (!oldDir || !newDir || !appDir || !out) {
    console.error('Usage: loss-report.mjs --old DIR --new DIR --app-export DIR --out FILE [--coverage-file FILE] [--hidden-files A,B]')
    process.exit(2)
  }
  const appKeys = await readAppKeys(appDir)
  const hiddenKeys = await readHiddenKeys(hiddenFiles)
  const oldOfficial = await readOfficialEntries(oldDir)
  const newOfficial = await readOfficialEntries(newDir)
  const report = {
    old: { sample: oldDir, ...compare(oldOfficial, appKeys, hiddenKeys) },
    new: { sample: newDir, ...compare(newOfficial, appKeys, hiddenKeys) },
    diff: diffSamples(oldOfficial, newOfficial, appKeys),
  }
  // The daily coverage check's own last result, read (not rerun, so its day-to-day memory is untouched).
  const coverageFile = arg('--coverage-file')
  if (coverageFile) {
    try {
      report.coverageLine = (await readFile(coverageFile, 'utf8')).split('\n')[0]
      report.coverageSavedAt = (await stat(coverageFile)).mtime.toISOString()
    } catch (error) { report.coverageLine = `not available (${error.code || error.message})` }
  }
  await writeFile(out, JSON.stringify(report, null, 1) + '\n')
  const t = (x) => `${x.totals.official} official items, ${x.totals.inApp} in the app, ${x.totals.hidden} hidden on purpose, ${x.totals.missing} missing`
  console.log(`Older sample: ${t(report.old)}`)
  console.log(`Today's sample: ${t(report.new)}`)
  const addedMissing = report.diff.added.filter(a => !a.inApp).length
  console.log(`New since the older sample: ${report.diff.added.length} entries, ${addedMissing} of them not in the app; ${report.diff.removed.length} removed`)
  for (const o of report.diff.onlyInOneSample) console.log(`Only in the ${o.in === 'new' ? "today's" : 'older'} sample (not compared): ${o.category}, ${o.entries} entries`)
  for (const [c, v] of Object.entries(report.new.perCategory)) console.log(`  ${c}: ${v.official} official, ${v.missing.length} missing`)
  console.log(`Hidden on purpose: ${hiddenKeys.size} entries, ${report.new.hiddenNotInOfficial.length} of them no longer in today's official data`)
  for (const k of report.new.hiddenNotInOfficial) console.log(`  ${k}`)
  if (report.coverageLine) console.log(`Daily coverage check: ${report.coverageLine}`)
}

#!/usr/bin/env node
// Stage 6: checks every hand-kept correction list against the official item list.
// A key that is an official path is fine. A key that is a name is resolved to its
// path when exactly one official item has it. Anything else is reported, never
// changed. Entries on the hidden-on-purpose list are reported on their own.
//   node scripts/updater/corrections-check.mjs --sample DIR [--data DIR] [--out FILE]
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readOfficialRecords } from './build-bundle.mjs'

// Official names can carry game markup such as "<ARCHWING> Amesha"; it is not part of the name.
const nameKey = (s) => String(s).replace(/<[^>]*>/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim()
const isPath = (k) => k.startsWith('/Lotus/')

export function buildIndex(records, recipes = []) {
  const ids = new Set()
  const byName = new Map()
  const nameOfId = new Map()
  const add = (name, id) => {
    const k = nameKey(name)
    if (!byName.has(k)) byName.set(k, [])
    if (!byName.get(k).includes(id)) byName.get(k).push(id)
  }
  for (const r of records) {
    ids.add(r.uniqueName)
    if (!r.name) continue
    nameOfId.set(r.uniqueName, r.name)
    add(r.name, r.uniqueName)
  }
  // A blueprint has no name of its own: it is "<result name> Blueprint".
  // Its ingredients are the parts a note may be kept under.
  const partsOf = new Map()
  for (const rec of recipes) {
    const result = nameOfId.get(rec.resultType)
    if (!result) continue
    ids.add(rec.uniqueName)
    add(result + ' Blueprint', rec.uniqueName)
    const set = partsOf.get(nameKey(result)) || new Set()
    for (const ing of rec.ingredients || []) if (nameOfId.has(ing.ItemType)) set.add(nameKey(nameOfId.get(ing.ItemType)))
    partsOf.set(nameKey(result), set)
  }
  return { ids, byName, partsOf }
}

// A key such as "Verv" or "Tennocon 2017" names a whole family: it starts the name of at least one official item.
const isFamily = (key, index) => {
  const k = nameKey(key)
  if (!index.nameKeys) index.nameKeys = [...index.byName.keys()]
  return index.nameKeys.some((n) => n.startsWith(k + ' '))
}

const resolveName = (name, index) => [...new Set(index.byName.get(nameKey(name)) || [])]

export function checkList(keys, index) {
  const out = { total: keys.length, ok: [], nameOnly: [], composite: [], family: [], partUnknown: [], ambiguous: [], missing: [] }
  for (const key of keys) {
    if (isPath(key)) { (index.ids.has(key) ? out.ok : out.missing).push(key); continue }
    const bar = key.lastIndexOf('|')
    if (bar > 0) {
      const item = key.slice(0, bar)
      const part = key.slice(bar + 1)
      const hits = resolveName(item, index)
      if (!hits.length) { out.missing.push(key); continue }
      const partKnown = nameKey(part) === 'blueprint'
        || index.partsOf.get(nameKey(item))?.has(nameKey(part))
        || resolveName(item + ' ' + part, index).length > 0
      if (!partKnown) { out.partUnknown.push({ key, id: hits[0] }); continue }
      out.composite.push({ key, id: hits[0] })
      continue
    }
    const hits = resolveName(key, index)
    if (hits.length === 1) out.nameOnly.push({ key, id: hits[0] })
    else if (hits.length > 1) out.ambiguous.push({ key, ids: hits })
    else if (isFamily(key, index)) out.family.push({ key })
    else out.missing.push(key)
  }
  return out
}

const keysOf = (o) => Object.keys(o || {}).filter((k) => !k.startsWith('_'))

// The way each hand-kept file is shaped. A file that is absent or shaped
// differently is skipped, so a new file never breaks the check.
export function extractLists(files) {
  const lists = {}
  const pe = files['placeholder-exceptions.json']
  if (Array.isArray(pe?.items)) lists['placeholder-exceptions'] = pe.items.map((i) => i.uniqueName).filter(Boolean)
  const ao = files['acquisition_overrides.json']
  if (ao?.components) lists['acquisition_overrides.components'] = keysOf(ao.components)
  if (ao?.mods) lists['acquisition_overrides.mods'] = keysOf(ao.mods)
  for (const f of ['nightwave-always-available', 'cosmetic-catalog-additions', 'verified-routes.hand-added']) {
    if (files[f + '.json']) lists[f] = keysOf(files[f + '.json'])
  }
  return lists
}

const HIDDEN = 'placeholder-exceptions'

export function buildCorrectionsReport(lists, index) {
  const lines = []
  const results = {}
  let needsAttention = false
  for (const [name, keys] of Object.entries(lists)) {
    const r = (results[name] = checkList(keys, index))
    const bad = r.missing.length + r.ambiguous.length + r.partUnknown.length
    if (bad) needsAttention = true
    const label = name === HIDDEN ? 'hidden-on-purpose list' : name
    lines.push(`${label}: ${r.total} entries, ${r.ok.length} match an official path, ${r.nameOnly.length} are kept by name only (could be moved to a path), ${r.composite.length} are item-and-part keys that check out, ${r.family.length} name a whole family of items, ${r.partUnknown.length} are item-and-part keys whose part is unknown, ${r.ambiguous.length} match several items, ${r.missing.length} match nothing.`)
    if (r.partUnknown.length) lines.push(`  Part not found: ${r.partUnknown.slice(0, 10).map((p) => p.key).join(', ')}${r.partUnknown.length > 10 ? ` … and ${r.partUnknown.length - 10} more` : ''}`)
    if (name === HIDDEN && r.missing.length) lines.push(`  Hidden-on-purpose entries that no longer match an official item: ${r.missing.join(', ')}`)
    else if (r.missing.length) lines.push(`  No longer match: ${r.missing.slice(0, 15).join(', ')}${r.missing.length > 15 ? ` … and ${r.missing.length - 15} more` : ''}`)
  }
  return { needsAttention, text: lines.join('\n'), results }
}

export async function loadFiles(dataDir) {
  const files = {}
  for (const f of ['placeholder-exceptions', 'acquisition_overrides', 'nightwave-always-available', 'cosmetic-catalog-additions', 'verified-routes.hand-added']) {
    try { files[f + '.json'] = JSON.parse(await readFile(join(dataDir, f + '.json'), 'utf8')) } catch { /* absent file is skipped */ }
  }
  return files
}

async function main() {
  const a = process.argv.slice(2)
  const arg = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null }
  const sample = arg('--sample')
  if (!sample) { console.error('usage: corrections-check.mjs --sample DIR [--data DIR] [--out FILE]'); process.exit(2) }
  const dataDir = resolve(arg('--data') || fileURLToPath(new URL('../../src-tauri/data/assets/data', import.meta.url)))
  const recipes = JSON.parse(await readFile(join(resolve(sample), 'ExportRecipes_en.json'), 'utf8')).ExportRecipes || []
  const index = buildIndex(await readOfficialRecords(resolve(sample)), recipes)
  const report = buildCorrectionsReport(extractLists(await loadFiles(dataDir)), index)
  console.log(report.text)
  if (arg('--out')) await writeFile(arg('--out'), JSON.stringify(report.results, null, 1))
  process.exit(report.needsAttention ? 3 : 0)
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main()

// What the scheduled check reports: notes that newly stopped matching since the last
// check (a rename is the usual cause), and every hidden-on-purpose entry that no longer matches.
export function diffMissing(results, previous) {
  const saved = []
  const newlyMissing = []
  const before = previous ? new Set(previous) : null
  for (const [list, r] of Object.entries(results)) {
    for (const key of r.missing) {
      saved.push(list + '\t' + key)
      if (before && !before.has(list + '\t' + key)) newlyMissing.push({ list, key })
    }
  }
  return { newlyMissing, hiddenMissing: results[HIDDEN]?.missing || [], saved }
}

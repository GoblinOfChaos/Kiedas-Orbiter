#!/usr/bin/env node
// Way-to-get pass of the Builder: judges every item in a prepared data file with
// the app's own way-to-get drawer logic (scripts/item-completeness.mjs), fed with
// the official drop page, and sorts each item by where its way-to-get comes from,
// in the fixed order. Items with nothing real are "source unknown" and listed.
//   node scripts/updater/way-to-get.mjs --bundle FILE --out FILE [--drop-page HTML]
// Without --drop-page the app's saved official drop copy is read (read only).
import os from 'node:os'
import path from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export const KIND_ORDER = ['official drop page', 'official game data', 'wiki', 'hand note', 'community copy', 'other']

// Where one way-to-get line came from, by the origin the drawer records on it.
export function kindOfSource(source) {
  if (!source || source.type === 'unresearched') return null
  const origin = String(source.source ?? '')
  if (origin === 'de') return 'official drop page'
  if (/^DE\b/.test(origin)) return 'official game data'
  if (/wiki/i.test(origin)) return 'wiki'
  if (/manual override|acquisition table/i.test(origin)) return 'hand note'
  if (/warframe-items|WFCD|drops\.wf/i.test(origin)) return 'community copy'
  return 'other'
}

export function bestKind(sources = []) {
  const kinds = new Set(sources.map(kindOfSource).filter(Boolean))
  return KIND_ORDER.find((kind) => kinds.has(kind)) ?? 'source unknown'
}

const SKIP_RULES = new Set(['hidden', 'not-item'])
const screenOf = (place) => place.startsWith('foundry_') ? 'foundry' : place.split(':')[0]

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
  const bundleFile = arg('--bundle'); const out = arg('--out'); const page = arg('--drop-page')
  if (!bundleFile || !out) { console.error('Usage: way-to-get.mjs --bundle FILE --out FILE [--drop-page HTML]'); process.exit(2) }

  const { loadRealHarness } = await import('../lib/real-data-harness.mjs')
  const { buildAcquisition } = await import('../item-completeness.mjs')
  const { parseDropTablesHtml } = await import('../../src/lib/deDropTables/parse.js')
  const { convertDeDropTables } = await import('../../src/lib/deDropTables/convert.js')
  const dataDir = process.env.PREVIEW_DATA_DIR || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data')
  const drops = page
    ? parseDropTablesHtml(await readFile(page, 'utf8'))
    : JSON.parse(await readFile(path.join(dataDir, 'export/de/DropTables.json'), 'utf8'))

  const harness = await loadRealHarness({ locale: 'en', dataDir })
  const base = harness.exportsBundle
  // Same step the app does when it starts (src/lib/dataProcessing.worker.js).
  harness.exportsBundle = { ...base, DEDropTables: drops, DropsAll: convertDeDropTables(drops, base.DropsAll) }

  const bundle = JSON.parse(await readFile(bundleFile, 'utf8'))
  const items = new Map()
  for (const e of bundle.entries) if (!SKIP_RULES.has(e.rule) && !items.has(e.uniqueName)) items.set(e.uniqueName, e)

  const byKind = {}
  const byScreen = {}
  const unknown = []
  let judgeFailed = 0
  for (const e of items.values()) {
    const name = e.name || harness.dict?.[e.name] || e.uniqueName
    const r = await buildAcquisition(harness, { unique_name: e.uniqueName }, name)
    const kind = r.ran ? bestKind(r.result?.sources || []) : 'judge failed'
    if (!r.ran) judgeFailed++
    byKind[kind] = (byKind[kind] || 0) + 1
    const screen = screenOf(e.place)
    byScreen[screen] ??= {}
    byScreen[screen][kind] = (byScreen[screen][kind] || 0) + 1
    if (kind === 'source unknown') unknown.push({ uniqueName: e.uniqueName, name: e.name, place: e.place })
  }
  const report = {
    builtAt: new Date().toISOString(),
    drops: { from: page ? 'official page ' + path.basename(page) : 'saved copy', fetchedAt: drops.fetchedAt ?? null, newSections: drops.newSections ?? [], unreadSections: drops.unreadSections ?? [] },
    items: items.size, byKind, byScreen, unknown,
  }
  await writeFile(out, JSON.stringify(report, null, 1) + '\n')
  console.log(items.size + ' items judged' + (judgeFailed ? ', judge failed on ' + judgeFailed : ''))
  for (const kind of [...KIND_ORDER, 'source unknown', 'judge failed']) if (byKind[kind]) console.log('  ' + kind + ': ' + byKind[kind])
  console.log('Source unknown by screen:')
  for (const [screen, kinds] of Object.entries(byScreen).sort((a, b) => (b[1]['source unknown'] || 0) - (a[1]['source unknown'] || 0))) {
    if (kinds['source unknown']) console.log('  ' + screen + ': ' + kinds['source unknown'])
  }
}

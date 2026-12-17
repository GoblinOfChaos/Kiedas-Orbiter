#!/usr/bin/env node
// Stage 6b: moves "how to get it" notes that are kept under an item's NAME to the item's
// permanent game path, so a rename never loses them. A note moves only when its name
// belongs to exactly one item in the whole catalog, and only if every item in the
// catalog still gets the same note afterwards; anything else stays under its name.
//   node scripts/updater/move-corrections.mjs --sample DIR --app-export DIR [--data DIR] [--apply]
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readOfficialRecords } from './build-bundle.mjs'
import { overrideTextFor } from '../../src/lib/overrideLookup.js'

const SECTIONS = ['components', 'mods']
const isPlainName = (k) => !k.startsWith('/Lotus/') && !k.includes('|')

export function planMoves(overrides, records) {
  const idsByName = new Map()
  for (const r of records) {
    if (!r.name) continue
    // Exact spelling only: the app looks notes up by the exact name, so a note under a
    // different spelling never showed, and moving it would bring it to life.
    if (!idsByName.has(r.name)) idsByName.set(r.name, new Set())
    idsByName.get(r.name).add(r.uniqueName)
  }
  const moves = []
  for (const section of SECTIONS) {
    for (const key of Object.keys(overrides?.[section] || {})) {
      if (!isPlainName(key)) continue
      const ids = idsByName.get(key)
      if (ids && ids.size === 1) moves.push({ section, key, id: [...ids][0] })
    }
  }
  return moves
}

export function applyMoves(overrides, moves) {
  const out = { ...overrides }
  for (const s of SECTIONS) if (overrides?.[s]) out[s] = { ...overrides[s] }
  const done = []
  for (const m of moves) {
    const sec = out[m.section]
    if (!sec || sec[m.key] === undefined || sec[m.id] !== undefined) continue
    sec[m.id] = sec[m.key]
    delete sec[m.key]
    done.push(m)
  }
  out.__applied = done
  return out
}

const asItem = (i) => ({ dropIndexKey: i.dropIndexKey ?? i.uniqueName, displayName: i.displayName ?? i.name })

export function changedItems(before, after, items) {
  const out = []
  for (const raw of items) {
    const it = asItem(raw)
    if (!it.displayName) continue
    if (overrideTextFor(before, it) !== overrideTextFor(after, it)) out.push(it)
  }
  return out
}

// Plans, applies and checks the moves. A move that changes what any item shows is put back.
export function moveSafely(overrides, records, extraItems = []) {
  let moves = planMoves(overrides, records)
  const items = [...records, ...extraItems]
  const reverted = []
  for (let round = 0; round < 6; round++) {
    const applied = applyMoves(overrides, moves)
    const done = applied.__applied
    delete applied.__applied
    const changed = changedItems(overrides, applied, items)
    if (!changed.length) return { overrides: applied, moved: done, reverted }
    const bad = new Set(changed.flatMap((c) => [c.displayName, c.dropIndexKey]))
    const isBad = (m) => bad.has(m.key) || bad.has(m.id)
    const keep = done.filter((m) => !isBad(m))
    for (const m of done.filter(isBad)) reverted.push({ ...m, reason: 'an item would show a different note' })
    moves = keep
  }
  throw new Error('moves did not settle')
}

async function readNamedRecords(dir) {
  const records = []
  for (const f of (await readdir(dir)).sort()) {
    if (!/^Export[A-Za-z]+(_en)?\.json$/.test(f)) continue
    let v
    try { v = JSON.parse(await readFile(join(dir, f), 'utf8')) } catch { continue }
    const lists = Array.isArray(v) ? [v] : Object.values(v || {}).filter(Array.isArray)
    for (const rows of lists) for (const e of rows) if (typeof e?.uniqueName === 'string' && typeof e.name === 'string') records.push({ uniqueName: e.uniqueName, name: e.name })
  }
  return records
}

async function main() {
  const a = process.argv.slice(2)
  const arg = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null }
  const sample = arg('--sample')
  const appExport = arg('--app-export')
  if (!sample || !appExport) { console.error('usage: move-corrections.mjs --sample DIR --app-export DIR [--data DIR] [--apply]'); process.exit(2) }
  const dataDir = resolve(arg('--data') || fileURLToPath(new URL('../../src-tauri/data/assets/data', import.meta.url)))
  const file = join(dataDir, 'acquisition_overrides.json')
  const overrides = JSON.parse(await readFile(file, 'utf8'))
  const recipes = JSON.parse(await readFile(join(resolve(sample), 'ExportRecipes_en.json'), 'utf8')).ExportRecipes || []
  const records = [...await readOfficialRecords(resolve(sample)), ...await readNamedRecords(resolve(appExport))]
  const nameOf = new Map(records.map((r) => [r.uniqueName, r.name]))
  // A blueprint shows as "<result> Blueprint"; its note may be asked for by the blueprint path or the result path.
  const extra = recipes.filter((r) => nameOf.has(r.resultType)).map((r) => ({ dropIndexKey: r.uniqueName, displayName: nameOf.get(r.resultType) + ' Blueprint' }))
  const result = moveSafely(overrides, records, extra)
  const count = (s) => result.moved.filter((m) => m.section === s).length
  console.log(`Moved to permanent paths: ${result.moved.length} (${count('components')} crafting-part notes, ${count('mods')} mod notes).`)
  console.log(`Put back under their names because an item would have shown a different note: ${result.reverted.length}.`)
  const left = (s) => Object.keys(result.overrides[s] || {}).filter(isPlainName).length
  console.log(`Still kept by name: ${left('components')} crafting-part notes, ${left('mods')} mod notes (shared names, unknown names, or paths that already hold a note).`)
  if (a.includes('--apply')) {
    await writeFile(file, JSON.stringify(result.overrides, null, 2) + '\n')
    await writeFile(join(dataDir, 'acquisition_overrides.moved.json'), JSON.stringify({ movedAt: new Date().toISOString(), note: 'Notes moved from a name key to the item path. To undo, put each note back under "key" and remove it from "id".', moves: result.moved }, null, 1) + '\n')
    console.log('Written: acquisition_overrides.json and acquisition_overrides.moved.json')
  } else console.log('Dry run: nothing written. Add --apply to write.')
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main()

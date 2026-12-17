#!/usr/bin/env node
// Learns where today's app places every item (read only) and saves the
// sorting table the Builder uses.
//   node scripts/updater/learn-placements.mjs [--out FILE]
// Sources: the inventory reader's screen lists, the Relics screen's list and the Cosmetics screen's list.
import os from 'node:os'
import path from 'node:path'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { learnTable, pickPlace } from './sorting-table.mjs'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const i = args.indexOf('--out')
const out = i >= 0 ? args[i + 1] : path.join(appDir, 'src-tauri/data/assets/data/updater-sorting-table.json')

const { loadRealHarness } = await import('../lib/real-data-harness.mjs')
const { parseInventory } = await import('../../src/lib/inventoryParser.js')
const dataDir = process.env.PREVIEW_DATA_DIR || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data')
const harness = await loadRealHarness({ locale: 'en', dataDir })
const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)

const rowsByItem = new Map()
for (const [list, rows] of Object.entries(parsed)) {
  if (!Array.isArray(rows)) continue
  for (const row of rows) {
    const key = row?.unique_name || row?.uniqueName
    if (typeof key !== 'string') continue
    if (!rowsByItem.has(key)) rowsByItem.set(key, [])
    rowsByItem.get(key).push({ list, category: row.category })
  }
}
const placements = []
for (const [key, rows] of rowsByItem) {
  const place = pickPlace(rows)
  if (place) placements.push([key, place])
}
const placed = new Set(placements.map(([k]) => k))
const add = (key, place) => { if (!placed.has(key)) { placed.add(key); placements.push([key, place]) } }
const ex = harness.exportsBundle
for (const key of Object.keys(ex.ExportRelics || {})) add(key, 'relics')

// Cosmetics screen: the screen's own shared rules, so each item gets its tab.
// No inventory is used, so the table is the same on any computer.
const { buildCosmeticsItems } = await import('../../src/lib/cosmeticsCatalog.js')
const readData = async (name) => JSON.parse(await (await import('node:fs/promises')).readFile(path.join(appDir, 'src-tauri/data/assets/data', name), 'utf8'))
const cosmeticsItems = buildCosmeticsItems({ exportData: { ...ex, dict: harness.dict }, rawInventory: {}, honoriaData: await readData('honorias.json'), capturaData: await readData('captura-scenes.json') })
for (const item of cosmeticsItems) {
  add(item.uniqueName, 'cosmetics:' + item.type)
}
// The Cosmetics tab is more exact than the Inventory's general appearance list.
const cosmeticTab = new Map()
for (const item of cosmeticsItems) cosmeticTab.set(item.uniqueName, 'cosmetics:' + item.type)
for (const p of placements) if (p[1] === 'appearance_catalog' && cosmeticTab.has(p[0])) p[1] = cosmeticTab.get(p[0])

const table = learnTable(placements)
const counts = {}
for (const [, place] of placements) counts[place] = (counts[place] || 0) + 1
await writeFile(out, JSON.stringify({ learnedAt: new Date().toISOString(), items: placements.length, counts, table }) + '\n')
console.log(`${placements.length} items learned into ${Object.keys(counts).length} places; ${Object.values(table.folders).filter(Boolean).length} clear folders, ${Object.values(table.folders).filter(v => !v).length} mixed`)
console.log(`Saved to ${out}`)

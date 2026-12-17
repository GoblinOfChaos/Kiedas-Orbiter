import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR, detectDictLocale } from '../../scripts/lib/real-data-harness.mjs'
import { BLUEPRINT_SUFFIX } from '../../src/lib/warframeUtils.js'

const clean = s => String(s ?? '').replace(/<[^>]*>/g, '').trim()
const tableNames = ['ExportWarframes', 'ExportWeapons', 'ExportSentinels', 'ExportResources', 'ExportUpgrades', 'ExportGear', 'ExportCustoms', 'ExportArcanes', 'ExportKeys', 'ExportAvionics', 'ExportRecipes', 'ExportRelics', 'ExportBundles', 'ExportChallenges', 'ExportNightwave', 'ExportSyndicates', 'ExportVendors', 'ExportFlavour', 'ExportBoosterPacks']

function asMap(value, key) {
  const table = value?.[key] ?? value
  return Array.isArray(table) ? Object.fromEntries(table.map(e => [e.uniqueName || e.ItemType || e.name, e])) : table || {}
}

export function resolveName(un, tables, dict, fallback, depth = 0, suffix = ' Blueprint') {
  if (!un || depth > 3) return { official: '', source: 'no official file', verified: false }
  const norm = String(un).replace('/StoreItems/', '/')
  for (const { key, file, entries } of tables) {
    const entry = entries[un] || entries[norm]
    if (!entry) continue
    const name = entry.name ?? entry.displayName
    if (name && dict[name]) return { official: clean(dict[name]), source: `${file} + dict.json`, verified: true }
    if (name && !String(name).startsWith('/Lotus/')) return { official: clean(name), source: file, verified: true }
    if (key === 'ExportRecipes' && entry.resultType) {
      const base = resolveName(entry.resultType, tables, dict, fallback, depth + 1, suffix)
      if (base.verified) return { official: `${base.official}${suffix}`, source: `${file} + ${base.source} (derived blueprint label, not an official full name)`, verified: false }
    }
  }
  const found = fallback.get(un) || fallback.get(norm)
  return found?.name ? { official: clean(found.name), source: 'AcquisitionItems fallback', verified: false } : { official: '', source: 'no official file', verified: false }
}

function readTables(dataDir, locale) {
  const tables = []
  for (const key of tableNames) {
    const files = [`export/de/${key}_${locale}.json`, `export/${key}_${locale}.json`]
    if (locale === 'en') files.push(`export/${key}.json`)
    for (const file of files) {
      const full = path.join(dataDir, file)
      if (fs.existsSync(full)) tables.push({ key, file, entries: asMap(JSON.parse(fs.readFileSync(full, 'utf8')), key) })
    }
  }
  return tables
}

function collectRows(inv) {
  const rows = []
  for (const [bucket, value] of Object.entries(inv)) {
    if (Array.isArray(value)) {
      for (const item of value) if (item?.unique_name) rows.push({ bucket, unique_name: item.unique_name, app: item.name ?? '' })
    } else if (value && typeof value === 'object') {
      for (const set of Object.values(value)) for (const part of set?.parts || []) if (part?.unique_name) rows.push({ bucket, unique_name: part.unique_name, app: part.name ?? '' })
    }
  }
  const seen = new Set()
  return rows.filter(row => { const key = `${row.bucket}|${row.unique_name}|${row.app}`; if (seen.has(key)) return false; seen.add(key); return true })
}

export async function runNameDiff({ dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR, locale = 'en' } = {}) {
  const harness = await loadRealHarness({ dataDir, locale })
  const bundle = harness.exportsBundle
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
  const rows = collectRows(parseInventory(raw, bundle, bundle.dict || {}, locale, null))
  const dictFile = path.join(dataDir, 'export/dict.json')
  const rawDict = fs.existsSync(dictFile) ? JSON.parse(fs.readFileSync(dictFile, 'utf8')) : {}
  const dict = locale === 'en' && detectDictLocale(rawDict).locale === 'en' ? rawDict : {}
  const tables = readTables(dataDir, locale)
  const fallback = new Map()
  for (const item of bundle.AcquisitionItems || []) {
    if (item.uniqueName) fallback.set(item.uniqueName, item)
    for (const component of item.components || []) if (component.uniqueName) fallback.set(component.uniqueName, component)
  }
  const rules = JSON.parse(fs.readFileSync(new URL('../evidence/task103/exceptions.json', import.meta.url), 'utf8'))
  const full = rows.map(row => ({ ...row, ...resolveName(row.unique_name, tables, dict, fallback, 0, BLUEPRINT_SUFFIX[locale] ?? ' Blueprint') }))
  const unverified = full.filter(row => !row.verified)
  const mismatches = full.filter(row => row.verified && row.official !== row.app)
  function reason(m) {
    const app = String(m.app), off = String(m.official)
    const stripped = app.replace(/\s*\([^)]*\)\s*$/, '')
    const paren = /\(([^)]*)\)\s*$/.exec(app)?.[1] ?? ''
    if (app.toLowerCase() === off.toLowerCase()) return rules.case
    if (app.startsWith('Flawed ') && app.slice(7) === off) return rules.flawed
    if (off === `${app} Blueprint`) return rules.blueprint
    if (stripped.toLowerCase() === off.toLowerCase() || paren.toLowerCase() === off.toLowerCase() || stripped === paren && paren) return rules.brackets
    if (app.startsWith('Veiled ') || m.bucket === 'rivens' || m.unique_name.startsWith('/Lotus/Upgrades/Mods/Randomized/')) return rules.riven
    return null
  }
  const explained = mismatches.map(m => ({ ...m, reason: reason(m) })).filter(m => m.reason)
  const real = mismatches.filter(m => !reason(m))
  return { locale, rows: rows.length, full, mismatches, explained, real, unverified }
}

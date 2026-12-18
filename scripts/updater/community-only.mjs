// Items the app's main item lists have but the official game files do not (old, removed or internal entries).
// The app marks these on screen as "community data" (owner's rule of 2026-12-17). Only the kinds a player can
// see as an item are listed; quest keys and recipes work behind the scenes and are left out.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const VISIBLE_TABLES = ['ExportWeapons', 'ExportSentinels', 'ExportResources', 'ExportUpgrades', 'ExportCustoms', 'ExportFlavour', 'ExportArcanes']

// tables: { ExportWeapons: [...] or {uniqueName: entry}, ... }; officialIds: Set of official uniqueNames.
// officialNames (lower-case names of official entries) and dict (language key -> English name) are optional: an entry
// whose shown name exists officially under another id is a duplicate id, not a community-only item.
export function communityOnlyItems(tables, officialIds, { officialNames = null, dict = {} } = {}) {
  const out = new Set()
  for (const t of VISIBLE_TABLES) {
    const j = tables[t]
    if (!j) continue
    const nameOf = (e) => String(dict[e?.name] || e?.name || '').toLowerCase()
    const entries = Array.isArray(j) ? j : Object.entries(j).map(([k, v]) => ({ uniqueName: k, ...v }))
    for (const e of entries) {
      const id = e?.uniqueName
      if (id && !officialIds.has(id) && !(officialNames && nameOf(e) && officialNames.has(nameOf(e)))) out.add(id)
    }
  }
  return [...out].sort()
}

export async function readExportTables(dir) {
  const tables = {}
  for (const t of VISIBLE_TABLES) {
    try { tables[t] = JSON.parse(await readFile(join(dir, t + '.json'), 'utf8')) } catch { /* table missing: skipped */ }
  }
  return tables
}

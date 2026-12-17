// The saved mirror may predate Railjack support. Use the cached official
// section in memory too, so the main window and hidden checks see the same list.
export async function loadRailjackWeapons(exports, readBytes) {
  if (!exports) return exports
  try {
    const bytes = await readBytes('data/export/de/ExportWeapons_en.json')
    if (!bytes) return exports
    const official = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)))
    const records = official.ExportRailjackWeapons
    if (!Array.isArray(records)) return exports
    const weapons = { ...exports.ExportWeapons }
    for (const record of records) {
      if (!record?.uniqueName) continue
      weapons[record.uniqueName] = { ...weapons[record.uniqueName], ...record }
    }
    return { ...exports, ExportWeapons: weapons }
  } catch { return exports } // An absent optional cache leaves saved data usable.
}

export function filterRailjackItems(items = [], type = 'all') {
  return type === 'all' ? items : items.filter((item) => item.railjack_type === type)
}

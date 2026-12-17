const canonical = (path) => typeof path === 'string' ? path.replaceAll('/StoreItems/', '/').toLowerCase() : ''

const excluded = new Set([
  '/lotus/types/restoratives/consumable/glyphconsumable',
  '/lotus/types/restoratives/consumable/glyphconsumablenocharges',
  '/lotus/types/avatarimages/avatarimagephglyph',
])

export function buildGlyphItems(exportData, owned, imageFor) {
  const items = []
  const seen = new Set()
  const dict = exportData?.dict || {}
  const add = (uniqueName, entry, official) => {
    const key = canonical(uniqueName)
    if (!key || excluded.has(key) || key.includes('/upgrades/skins/sigils/') || seen.has(key)) return
    const name = dict[entry?.name] || entry?.name
    if (!name) return
    const isOwned = owned.has(key)
    seen.add(key)
    items.push({ uniqueName, name, kind: 'Glyph', type: 'Glyph', owned: isOwned, ownershipTier: isOwned ? 'universal' : 'unowned', icon: imageFor(entry, uniqueName, official) })
  }
  for (const [path, entry] of Object.entries(exportData?.WI_Glyphs || {})) add(path, entry, false)
  for (const [path, entry] of Object.entries(exportData?.ExportFlavour || {})) {
    if (canonical(path).includes('/avatarimages/')) add(path, entry, true)
  }
  return items
}

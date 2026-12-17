export const FLAVOUR_EXTRA_GROUPS = [
  { prefix: '/lotus/types/game/kubrowpet/', kind: 'Kubrow Color', type: 'Companion', screen: 'Cosmetics (kubrow colors)' },
  { prefix: '/lotus/types/game/catbrowpet/', kind: 'Kavat Color', type: 'Companion', screen: 'Cosmetics (kavat colors)' },
  { prefix: '/lotus/types/storeitems/suitcustomizations/', kind: 'Warframe Color Option', type: 'Palette', screen: 'Cosmetics (warframe colors)' },
  { prefix: '/lotus/interface/graphics/customui/', kind: 'Interface Background', type: 'Interface', screen: 'Cosmetics (interface backgrounds)' },
  { prefix: '/lotus/types/game/quarterswallpapers/', kind: 'Quarters Stencil', type: 'Decoration', screen: 'Cosmetics (quarters stencils)' },
  { prefix: '/lotus/types/game/actionfiguredioramas/', kind: 'Display Vignette', type: 'Decoration', screen: 'Cosmetics (display vignettes)' },
  { prefix: '/lotus/types/game/notepacks/', kind: 'Instrument Pack', type: 'Instrument', screen: 'Cosmetics (instrument packs)' },
  { prefix: '/lotus/types/game/posesets/', kind: 'Pose Set', type: 'Animation', screen: 'Cosmetics (pose sets)' },
  { prefix: '/lotus/types/items/videowallsoundscapes/', kind: 'Soundscape', type: 'Decoration', screen: 'Cosmetics (soundscapes)' },
  { prefix: '/lotus/types/items/videowallbackdrops/', kind: 'Backdrop', type: 'Decoration', screen: 'Cosmetics (backdrops)' },
  { prefix: '/lotus/types/items/events/', kind: 'Relay Ticket', type: 'Other', screen: 'Cosmetics (relay tickets)' },
  { prefix: '/lotus/upgrades/skins/liset/', kind: 'Landing Craft Ornament', type: 'Decoration', screen: 'Cosmetics (landing craft ornaments)' },
  { prefix: '/lotus/upgrades/skins/promo/twitch/lisetskin', kind: 'Landing Craft Ornament', type: 'Decoration', screen: 'Cosmetics (landing craft ornaments)' },
  { prefix: '/lotus/types/game/shipscenes/', kind: 'Orbiter Decoration', type: 'Decoration', screen: 'Cosmetics (orbiter scenes)' },
  { prefix: '/lotus/types/items/arcade/', kind: 'Arcade Game', type: 'Decoration', screen: 'Cosmetics (arcade games)' },
]

function readByOtherReader(key) {
  return key.includes('/avatarimages/') || key.startsWith('/lotus/types/items/titles/') || key.startsWith('/lotus/types/items/emotes/')
}

export function buildFlavourExtraItems(exportData, owned, imageFor) {
  const dict = exportData?.dict || {}
  return Object.entries(exportData?.ExportFlavour || {}).flatMap(([uniqueName, entry]) => {
    const key = uniqueName.replaceAll('/StoreItems/', '/').toLowerCase()
    if (readByOtherReader(key)) return []
    const group = FLAVOUR_EXTRA_GROUPS.find(item => uniqueName.toLowerCase().startsWith(item.prefix) || key.startsWith(item.prefix))
    const name = dict[entry?.name] || entry?.name
    if (!name) return []
    const isOwned = owned.has(key)
    return [{ uniqueName, name, kind: group?.kind || 'Other', type: group?.type || 'Other', owned: isOwned, ownershipTier: isOwned ? 'universal' : 'unowned', icon: imageFor(entry, uniqueName, true) }]
  })
}

export function countSkippedNoName(exportData) {
  return Object.entries(exportData?.ExportFlavour || {}).filter(([uniqueName, entry]) =>
    !readByOtherReader(uniqueName.replaceAll('/StoreItems/', '/').toLowerCase()) && !(exportData?.dict?.[entry?.name] || entry?.name)).length
}

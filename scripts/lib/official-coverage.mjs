import { FLAVOUR_EXTRA_GROUPS } from '../../src/lib/flavourExtraGroups.js'

// These paths follow the readers on the Cosmetics screen. Glyphs may occur
// anywhere in an avatarimages folder, rather than under one fixed prefix.
export const FLAVOUR_RULES = [
  { prefix: '/lotus/types/items/emotes/', screen: 'Cosmetics (emotes)' },
  { prefix: '/avatarimages/', screen: 'Cosmetics (glyphs)', contains: true },
  { prefix: '/lotus/types/items/titles/', screen: 'Cosmetics (honoria)' },
  { prefix: '/lotus/upgrades/skins/liset/', screen: 'Cosmetics (landing craft ornaments)' },
  ...FLAVOUR_EXTRA_GROUPS.map(({ prefix, screen }) => ({ prefix, screen })),
]

export const canonicalKey = name => name.replaceAll('/StoreItems/', '/').toLowerCase()

export function classifyOfficialEntries({ table, entries, rules = [], notItems, shownKeys, baseAppearance, dict = {}, shownNames }) {
  const shown = []
  const notItem = []
  const gaps = []
  const nameless = []
  const itemTable = table !== 'ExportFlavour' && !!shownKeys
  const baseKeys = table === 'ExportCustoms' ? new Set([...(baseAppearance || [])].map(canonicalKey)) : new Set()
  const exclusions = new Map((notItems?.items || []).map(item => [item.uniqueName.replaceAll('/StoreItems/', '/'), item.reason]))
  for (const uniqueName of Object.keys(entries || {})) {
    const key = uniqueName.toLowerCase()
    const rule = rules.find(item => item.contains ? key.includes(item.prefix) : key.startsWith(item.prefix))
    const exclusionKey = uniqueName.replaceAll('/StoreItems/', '/')
    const name = entries[uniqueName]?.name
    const displayName = dict[name] || name
    if (shownKeys?.has(canonicalKey(uniqueName))) shown.push({ uniqueName, screen: 'Inventory' })
    else if (rule) shown.push({ uniqueName, screen: rule.screen })
    else if (exclusions.has(exclusionKey)) notItem.push({ uniqueName, reason: exclusions.get(exclusionKey) })
    else if (baseKeys.has(canonicalKey(uniqueName))) notItem.push({ uniqueName, reason: 'part of a base item' })
    else if (itemTable && !displayName) nameless.push({ uniqueName, reason: 'no display name' })
    else if (itemTable && shownNames?.has(displayName.toLowerCase())) shown.push({ uniqueName, screen: 'shown under another record' })
    else gaps.push({ uniqueName })
  }
  return { shown, notItem, nameless, gaps, counts: { shown: shown.length, notItem: notItem.length, nameless: nameless.length, gaps: gaps.length } }
}

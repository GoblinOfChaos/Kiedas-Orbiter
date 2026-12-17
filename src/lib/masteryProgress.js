// Mastery progress (0-100) toward the next rank. One shared copy used by the
// main window (MonitoringContext) and the overlay (MirroredMonitoringProvider).
// Duplicate real items (e.g. the Grimoire family) are collapsed before summing so
// this matches Mastery.jsx's own deduped total.
const getXPForRank = (r) => r <= 0 ? 0 : r <= 30 ? r * r * 2500 : 2250000 + (r - 30) * 147500
const getXPNeededFor = (r) => r <= 30 ? (2 * r - 1) * 2500 : 147500
const ITEM_CATS = ['warframes', 'primary', 'secondary', 'melee', 'kitgunChambers', 'zawStrikes', 'amps',
  'sentinels', 'companion_weapons', 'moaHeads', 'houndHeads', 'beasts',
  'archwings', 'archweapons', 'necramechs', 'plexus', 'kdrives']
const MODULAR_CATS = new Set(['kitgunChambers', 'zawStrikes', 'amps', 'moaHeads', 'houndHeads', 'beasts', 'kdrives'])

export function computeMasteryProgress(inventoryData) {
  if (!inventoryData) return 0
  const currentRank = inventoryData.account?.mastery_rank
  if (currentRank == null) return 0
  const dedupedXP = (cat) => {
    const best = new Map()
    for (const item of inventoryData[cat] ?? []) {
      const key = MODULAR_CATS.has(cat) ? item.unique_name : (item.name || '').trim().toLowerCase()
      const prev = best.get(key)
      if (!prev || (item.mastery_xp || 0) > (prev.mastery_xp || 0)) best.set(key, item)
    }
    return [...best.values()].reduce((s, i) => s + (i.mastery_xp || 0), 0)
  }
  const itemXP = ITEM_CATS.reduce((sum, cat) => sum + dedupedXP(cat), 0)
  const intrinsicXP = (inventoryData.intrinsics ?? []).reduce((s, i) => s + (i.mastery_xp || 0), 0)
  const sc = inventoryData.starchart ?? {}
  const totalXP = itemXP + intrinsicXP + (sc.origin_xp ?? 0) + (sc.steel_path_xp ?? 0)
  const xpIntoRank = Math.max(0, totalXP - getXPForRank(currentRank))
  const xpNeeded = getXPNeededFor(currentRank + 1)
  return xpNeeded > 0 ? Math.min(100, (xpIntoRank / xpNeeded) * 100) : 100
}

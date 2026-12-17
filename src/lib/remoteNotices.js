// Notices carried by the published data file: a short warning can be turned on or off
// without a new app version. Anything malformed is skipped, never thrown.
export function activeNotices(list, { now, gameVersion = null, appBuild = null }) {
  if (!Array.isArray(list)) return []
  const t = now.getTime()
  return list.filter((n) => {
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || typeof n.text !== 'string') return false
    const from = n.from ? Date.parse(n.from) : -Infinity
    const until = n.until ? Date.parse(n.until) : Infinity
    if (Number.isNaN(from) || Number.isNaN(until) || t < from || t > until) return false
    if (n.gameVersion && n.gameVersion !== gameVersion) return false
    if (appBuild != null && n.minBuild != null && appBuild < n.minBuild) return false
    if (appBuild != null && n.maxBuild != null && appBuild > n.maxBuild) return false
    return true
  })
}

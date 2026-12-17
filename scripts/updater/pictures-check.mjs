// Picture check: every official item should have an official picture the app can fetch
// (a path plus a content mark in the official picture list). Names the ones that do not.
// Map nodes have no pictures by design and the picture list's own rows are not items.
const SKIP = new Set(['ExportManifest', 'ExportRegions'])

function hasFetchablePicture(texture) {
  if (typeof texture !== 'string') return false
  const i = texture.lastIndexOf('!')
  return i > 0 && i < texture.length - 1
}

// previous = saved list of ids with no picture from the last run (null on the first run).
export function checkPictures(records, manifest, previous) {
  const texture = new Map((manifest || []).map((m) => [m.uniqueName, m.textureLocation]))
  const seen = new Set()
  const noPicture = []
  for (const r of records) {
    if (SKIP.has(r.category) || seen.has(r.uniqueName)) continue
    seen.add(r.uniqueName)
    if (!hasFetchablePicture(texture.get(r.uniqueName))) noPicture.push({ uniqueName: r.uniqueName, name: r.name || r.uniqueName })
  }
  const before = previous ? new Set(previous) : null
  const newlyNoPicture = before ? noPicture.filter((e) => !before.has(e.uniqueName)) : []
  return { checked: seen.size, noPicture, newlyNoPicture, saved: noPicture.map((e) => e.uniqueName) }
}

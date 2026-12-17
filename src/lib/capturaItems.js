const canonical = (path) => String(path || '').replaceAll('/StoreItems/', '/').toLowerCase()

const normalizeName = (name) => String(name || '').replace(/[\u2018\u2019]/g, "'").trim().toLowerCase()

const WIKI_NAME_ALIASES = {
  'amphitheater scene': 'ampitheater scene',
  'central mall backroom scene': 'central mall backrooms scene',
  'saturn six scene': 'saturn six',
  'zariman brig scene': 'zariman brig bay scene',
}

const withCommas = (text) => String(text || '').replace(/\b\d{4,}\b/g, (n) => Number(n).toLocaleString('en-US'))

function formatAcquisitionText(scene) {
  const howToGet = withCommas(scene?.howToGet || '').trim()
  if (!howToGet) return ''
  const price = withCommas(scene?.price || '').trim()
  const requirement = withCommas(scene?.requirement || '').trim()
  let main = howToGet
  if (price) main += ` for ${price}`
  if (requirement) main += `, ${requirement} needed`
  if (!/[.!?]$/.test(main)) main += '.'
  return scene?.tradable ? `${main} Can be traded.` : main
}

export function buildCapturaItems(exportData, owned, wiki, resolveIcon = null) {
  const scenesByName = new Map((wiki?.scenes || []).map((scene) => [normalizeName(scene.name), scene]))
  const dict = exportData?.dict || {}
  return Object.entries(exportData?.ExportResources || {}).flatMap(([uniqueName, entry]) => {
    if (!/\/photobooth/i.test(uniqueName)) return []
    const rawName = dict[entry?.name] || entry?.name
    const name = String(rawName || '').trim()
    if (!name) return []
    const lookupKey = normalizeName(name)
    const scene = scenesByName.get(lookupKey) || scenesByName.get(WIKI_NAME_ALIASES[lookupKey])
    const fallbackText = String(dict[entry?.description] || entry?.description || '').trim()
    const acquisitionText = scene ? formatAcquisitionText(scene) : fallbackText
    const isOwned = owned.has(canonical(uniqueName))
    const icon = resolveIcon ? resolveIcon(entry, uniqueName) : null
    return [{
      uniqueName,
      name,
      kind: 'Captura',
      type: 'Captura',
      owned: isOwned,
      ownershipTier: isOwned ? 'universal' : 'unowned',
      icon,
      acquisitionText,
    }]
  })
}

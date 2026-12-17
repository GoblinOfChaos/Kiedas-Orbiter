const canonical = (path) => String(path || '').replaceAll('/StoreItems/', '/').toLowerCase()

// The wiki data page writes some text with its own codes; show plain words instead.
const CURRENCY_LABELS = { cc: 'Credits', sc: 'Standing' }
const withCommas = (n) => Number(String(n).replace(/,/g, '')).toLocaleString('en-US')

export function cleanWikiText(raw) {
  return String(raw || '')
    .replace(/\{\{text\|\|(.+?)\|hover=(.+?)\}\}/gi, (_, shown, hover) => shown + ' (' + hover + ')')
    .replace(/\{\{sc\|([^|{}]+)\}\}/gi, (_, n) => withCommas(n) + ' Standing')
    .replace(/\{\{cc\|([^|{}]+)\}\}/gi, (_, n) => withCommas(n) + ' Credits')
    .replace(/\{\{[^|{}]+\|([^|{}]+)\}\}/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildHonoriaItems(exportData, owned, wiki, resolveIcon = null) {
  const titles = new Map((wiki?.titles || []).map((title) => [canonical(title.uniqueName), title]))
  const dict = exportData?.dict || {}
  return Object.entries(exportData?.ExportFlavour || {}).flatMap(([uniqueName, entry]) => {
    const key = canonical(uniqueName)
    if (!key.startsWith('/lotus/types/items/titles/')) return []
    const title = titles.get(key)
    const name = title?.name || dict[entry?.name] || entry?.name
    if (!name) return []
    const description = cleanWikiText(title ? title.description : (dict[entry?.description] || entry?.description || ''))
    const costs = title?.price
      ? Object.entries(title.price).map(([currency, amount]) => withCommas(amount) + ' ' + (CURRENCY_LABELS[currency] || currency))
      : []
    // The description often already says the cost ("for 5,000 Standing"); do not repeat it.
    const price = costs.filter((c) => !description.includes(c)).join(', ')
    const acquisitionText = [description, price && 'Costs ' + price + '.'].filter(Boolean).join(' ')
    const isOwned = owned.has(key)
    const icon = resolveIcon ? resolveIcon(entry, uniqueName) : null
    return [{ uniqueName, name, kind: 'Honoria', type: 'Honoria', owned: isOwned, ownershipTier: isOwned ? 'universal' : 'unowned', icon, acquisitionText }]
  })
}

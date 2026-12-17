/**
 * Resolve a cosmetic's player-facing display name from DE export language
 * keys, with WI/WFCD human-name fallbacks when dict is missing or incomplete.
 */

function isLanguagePath(value) {
  return typeof value === 'string' && /\/Lotus\/Language\//i.test(value)
}

function fromDict(dict, key) {
  if (!key || !dict) return null
  const resolved = dict[key] || dict[`/${key}`] || dict[String(key).replace(/^\//, '')]
  if (typeof resolved !== 'string' || !resolved.trim()) return null
  if (isLanguagePath(resolved)) return null
  return resolved.trim()
}

/**
 * @param {string} uniqueName
 * @param {{ name?: string } | null | undefined} entry
 * @param {Record<string, string>} dict
 * @param {Record<string, string>} [uniqueNameToName]
 * @param {object} [exportData]
 * @returns {string}
 */
export function resolveCosmeticName(uniqueName, entry, dict = {}, uniqueNameToName = {}, exportData = null) {
  const nameKey = entry?.name
  const fromEntry = fromDict(dict, nameKey)
  if (fromEntry) return fromEntry

  const wiName =
    exportData?.WI_Skins?.[uniqueName]?.name
    || exportData?.WI_Customs?.[uniqueName]?.name
    || exportData?.WI_Sigils?.[uniqueName]?.name
  if (typeof wiName === 'string' && wiName.trim() && !isLanguagePath(wiName)) {
    return wiName.trim()
  }

  const mapped = uniqueName && uniqueNameToName ? uniqueNameToName[uniqueName] : null
  if (typeof mapped === 'string' && mapped.trim()) {
    if (!isLanguagePath(mapped)) return mapped.trim()
    const fromMapped = fromDict(dict, mapped)
    if (fromMapped) return fromMapped
  }

  if (typeof nameKey === 'string' && nameKey.trim() && !isLanguagePath(nameKey)) {
    return nameKey.trim()
  }

  return typeof nameKey === 'string' ? nameKey : ''
}

export function exportDict(exportData) {
  return exportData?.dict ?? exportData?.['dict.en'] ?? {}
}

export { isLanguagePath }

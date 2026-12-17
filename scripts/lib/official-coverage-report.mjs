import fs from 'node:fs/promises'
import path from 'node:path'
import { classifyOfficialEntries, FLAVOUR_RULES } from './official-coverage.mjs'

export const TABLES = ['ExportFlavour', 'ExportWarframes', 'ExportWeapons', 'ExportUpgrades', 'ExportArcanes', 'ExportSentinels', 'ExportGear', 'ExportRecipes', 'ExportCustoms']

export function buildCoverageReport({ exportData, notItems, previousKeys, shownKeys, baseAppearance, dict = exportData.dict, shownNames }) {
  const earlier = Array.isArray(previousKeys) ? { ExportFlavour: previousKeys } : (previousKeys || {})
  const keysByTable = { ...earlier }
  const tableCounts = {}
  const lines = []
  const addedNames = []
  const addedLabels = []
  let firstRun = true
  for (const table of TABLES) {
    const flavour = table === 'ExportFlavour'
    if (!flavour && !shownKeys) continue
    const result = classifyOfficialEntries({ table, entries: exportData[table], rules: flavour ? FLAVOUR_RULES : [], notItems, shownKeys: flavour ? undefined : shownKeys, baseAppearance, dict, shownNames })
    const keys = result.gaps.map(item => item.uniqueName).sort()
    keysByTable[table] = keys
    tableCounts[table] = result.counts
    if (Array.isArray(earlier[table])) {
      firstRun = false
      const previous = new Set(earlier[table])
      for (const key of keys.filter(key => !previous.has(key))) {
        const name = exportData[table][key]?.name
        const label = (name && exportData.dict?.[name]) || name || key.split('/').pop()
        addedNames.push(flavour ? key : `${table}: ${key}`)
        addedLabels.push(flavour ? label : `${table}: ${label}`)
      }
    }
    const { shown, notItem, nameless, gaps } = result.counts
    lines.push(flavour
      ? `Official data coverage: ${shown} entries read by a screen, ${notItem} deliberately not items, ${gaps} with no screen`
      : `${table}: ${Object.keys(exportData[table] || {}).length} entries, ${shown} shown, ${notItem} hidden, ${nameless} with no name, ${gaps} with no screen`)
    const groups = new Map()
    for (const key of keys) {
      const group = '/' + key.toLowerCase().split('/').filter(Boolean).slice(0, 3).join('/')
      groups.set(group, (groups.get(group) || 0) + 1)
    }
    for (const [group, count] of [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, flavour ? 10 : 5)) {
      lines.push(`${group}: ${count}`)
    }
  }
  if (!firstRun) {
    lines.push(`New since last run: ${addedNames.length}`, ...addedNames.slice(0, 10))
  } else lines.push('First run: no earlier list to compare')
  return { lines, keys: keysByTable.ExportFlavour, keysByTable, counts: tableCounts.ExportFlavour, tableCounts, addedNames, addedLabels, firstRun }
}

export async function runCoverageReport({ root, exportPath, notItemsPath, outDir, computeShown, dict, shownNames, shownKeys, baseAppearance }) {
  try {
    const exportData = JSON.parse(await fs.readFile(exportPath, 'utf8'))
    const notItems = JSON.parse(await fs.readFile(notItemsPath, 'utf8'))
    let previousKeys
    try {
      previousKeys = JSON.parse(await fs.readFile(path.join(outDir, 'latest-keys.json'), 'utf8'))
      if (!Array.isArray(previousKeys) && (!previousKeys || typeof previousKeys !== 'object' || Object.values(previousKeys).some(keys => !Array.isArray(keys)))) throw new Error('Earlier coverage list is invalid')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (!exportData.ExportFlavour || typeof exportData.ExportFlavour !== 'object' || Array.isArray(exportData.ExportFlavour)) throw new Error('Official flavour data is missing')
    let catalog = {}
    let catalogError
    if (computeShown) {
      try { catalog = await computeShown() } catch (error) { catalogError = error.message || String(error) }
    }
    const report = buildCoverageReport({ exportData, notItems, previousKeys, dict: dict ?? exportData.dict, shownNames, shownKeys, baseAppearance, ...catalog })
    if (catalogError) report.lines.push(`Coverage for item tables: could not run (${catalogError})`)
    await fs.mkdir(outDir, { recursive: true })
    await fs.writeFile(path.join(outDir, 'latest.txt'), report.lines.join('\n') + '\n')
    await fs.writeFile(path.join(outDir, 'latest-keys.json'), JSON.stringify(report.keysByTable, null, 2) + '\n')
    return { ok: true, ...report }
  } catch (error) {
    return { ok: false, message: error.message }
  }
}

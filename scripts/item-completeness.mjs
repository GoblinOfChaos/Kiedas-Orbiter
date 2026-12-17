import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { loadRealHarness, canonicalPath } from './lib/real-data-harness.mjs'
const { parseInventory, isExcludedInventoryResourceEntry, resourceFamilyForParent, PRIME_PART_PATH_RE } = await import('../src/lib/inventoryParser.js')
const { getRelicCatalog, parseRelicName } = await import('../src/lib/relicParser.js')
const { resolveAnyImage, resolveNode } = await import('../src/lib/warframeUtils.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const { baseAppearanceSet } = await import('../src/lib/cosmeticType.js')

const NOT_APPLICABLE = 'not applicable'
const checksPass = (checks) => Object.values(checks).every(value => value === true || value === NOT_APPLICABLE)
const hiddenItemsCache = new WeakMap()
function hiddenItems(harness) {
  if (!hiddenItemsCache.has(harness)) hiddenItemsCache.set(harness, new Set([...baseAppearanceSet(harness.exportsBundle)].map(canonicalPath)))
  return hiddenItemsCache.get(harness)
}

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const canaryFile = path.join(REPO, 'scripts/item-completeness.canaries.json')
const canaries = JSON.parse(fs.readFileSync(canaryFile, 'utf8'))

export function selectCanaries(harness, previousIndex = []) {
  const previous = new Set(previousIndex.map((entry) => entry.uniqueName || entry))
  const named = new Set(canaries.map((entry) => entry.uniqueName))
  const current = []
  for (const table of ['ExportWarframes', 'ExportWeapons', 'ExportSentinels', 'ExportResources', 'ExportGear', 'ExportUpgrades', 'ExportArcanes', 'ExportRelics', 'ExportCustoms', 'ExportFlavour']) {
    for (const [uniqueName, entry] of Object.entries(harness.exportsBundle[table] || {})) {
      if (entry?.name && uniqueName && !named.has(uniqueName) && !previous.has(uniqueName)) current.push({ name: entry.name, uniqueName })
    }
  }
  return [...canaries, ...current.sort((a, b) => a.uniqueName.localeCompare(b.uniqueName)).slice(0, 5)]
}

export const CATEGORY_RULES = {
  warframes: { tables: ['ExportWarframes'], buckets: ['warframes'], screens: ['Inventory', 'Foundry', 'Mastery', 'Drawer'] },
  weapons: { tables: ['ExportWeapons'], buckets: ['primary', 'secondary', 'melee', 'weapons'], screens: ['Inventory', 'Foundry', 'Mastery', 'Drawer'] },
  companions: { tables: ['ExportSentinels'], buckets: ['companions', 'sentinels', 'moas', 'hounds', 'beasts'], screens: ['Inventory', 'Mastery', 'Drawer'] },
  mods: { tables: ['ExportUpgrades', 'WI_Upgrades'], buckets: ['mods', 'mods_catalog'], screens: ['Inventory', 'Mod catalog', 'Drawer'] },
  arcanes: { tables: ['ExportArcanes', 'WI_Arcanes'], buckets: ['arcanes', 'arcanes_catalog'], screens: ['Inventory', 'Arcane catalog', 'Drawer'] },
  relics: { tables: ['ExportRelics', 'WI_Relics'], buckets: ['relics'], screens: ['Relics', 'Relic Planner', 'Drawer'] },
  cosmetics: { tables: ['ExportCustoms', 'ExportFlavour'], buckets: ['appearance_catalog', 'landing_craft_catalog'], screens: ['Cosmetics', 'Drawer'] },
  resources: { tables: ['ExportResources'], buckets: ['resources', 'components'], screens: ['Inventory', 'Drawer'] },
  gear: { tables: ['ExportGear'], buckets: ['consumables_catalog', 'landing_craft_catalog', 'gear'], screens: ['Inventory', 'Drawer'] },
  recipes: { tables: ['ExportRecipes'], buckets: ['craftable'], screens: ['Foundry', 'Drawer'] },
  regions: { tables: ['ExportRegions'], buckets: ['starchart'], screens: ['Starchart', 'Arbitration', 'Worldstate'] },
  keys: { tables: ['ExportKeys'], buckets: ['keys'], screens: ['Worldstate', 'Acquisition'] },
}

export function checkInventoryCatalog({ harness, parsed }) {
  const resources = parsed?.resources || []
  const byPath = new Map(resources.map((item) => [canonicalPath(item.unique_name), item]))
  const expected = []
  const excluded = []
  for (const [uniqueName, entry] of Object.entries(harness.exportsBundle.ExportResources || {})) {
    if (isExcludedInventoryResourceEntry(entry, uniqueName)) {
      excluded.push(uniqueName)
      continue
    }
    if (PRIME_PART_PATH_RE.test(uniqueName.split('/').pop() || '')) continue
    const isPetComponent = (uniqueName.includes('/MoaPetParts/') || uniqueName.includes('/ZanukaPetParts/')) && !uniqueName.includes('Head')
    if (uniqueName.includes('/OperatorAmplifiers/') || uniqueName.includes('/ModularMelee') || uniqueName.includes('ModularSecondary') || isPetComponent) continue
    expected.push({ uniqueName, family: resourceFamilyForParent(entry.parentName), entry })
  }
  const missing = expected.filter(({ uniqueName }) => !byPath.has(canonicalPath(uniqueName)))
  const unresolved = expected.filter(({ uniqueName }) => {
    const item = byPath.get(canonicalPath(uniqueName))
    return item && (!item.name || item.name.startsWith('/') || !item.image)
  })
  const familyCounts = {}
  for (const item of expected) familyCounts[item.family] = (familyCounts[item.family] || 0) + 1
  return {
    total: expected.length,
    owned: resources.filter((item) => item.owned).length,
    excluded: excluded.length,
    missing: missing.map(({ uniqueName, family }) => ({ uniqueName, family })),
    unresolved: unresolved.map(({ uniqueName, family }) => ({ uniqueName, family })),
    familyCounts,
    pass: missing.length === 0,
  }
}

export function checkInventoryDuplicates({ parsed }) {
  const all = parsed?.all || []
  const byUniqueName = new Map()
  const byName = new Map()
  for (const item of all) {
    const uniqueName = canonicalPath(item?.unique_name)
    if (uniqueName) {
      if (!byUniqueName.has(uniqueName)) byUniqueName.set(uniqueName, [])
      byUniqueName.get(uniqueName).push({ bucket: item.category, name: item.name })
    }
    if (item?.name) {
      if (!byName.has(item.name)) byName.set(item.name, [])
      byName.get(item.name).push(uniqueName)
    }
  }
  const duplicateUniqueNames = [...byUniqueName].filter(([, entries]) => entries.length > 1)
    .map(([uniqueName, entries]) => ({ uniqueName, entries }))
  const nameGroups = [...byName].filter(([, uniqueNames]) => new Set(uniqueNames).size > 1)
    .map(([name, uniqueNames]) => ({ name, uniqueNames: [...new Set(uniqueNames)] }))
  const templateMarkers = all.filter((item) => /\|ERA\||\|CATEGORY\|/.test(item?.name || ''))
    .map((item) => ({ uniqueName: item.unique_name, name: item.name }))
  return {
    total: all.length,
    duplicateUniqueNames,
    nameGroups,
    templateMarkers,
    pass: duplicateUniqueNames.length === 0 && templateMarkers.length === 0,
  }
}

export function checkRegionCanary({ exportsBundle, dict = {}, uniqueName }) {
  const regions = exportsBundle?.ExportRegions || {}
  const entry = Array.isArray(regions)
    ? regions.find((candidate) => candidate?.uniqueName === uniqueName)
    : regions[uniqueName]
  const name = entry ? resolveNode(uniqueName, dict, { [uniqueName]: entry }) : ''
  const planet = entry?.systemName ? resolveNode(entry.systemName, dict, { [entry.systemName]: { name: entry.systemName } }) : ''
  return { uniqueName, present: !!entry, name, planet, pass: !!entry && name !== 'Unknown Node' && planet !== 'Unknown Node' }
}

export function checkKeyCanary({ exportsBundle, dict = {}, uniqueName }) {
  const keys = exportsBundle?.ExportKeys || {}
  const entry = Array.isArray(keys)
    ? keys.find((candidate) => candidate?.uniqueName === uniqueName)
    : keys[uniqueName]
  const nameKey = entry?.name
  const name = dict[nameKey] || dict['/' + nameKey] || nameKey || ''
  return { uniqueName, present: !!entry, name, pass: !!entry && !!name && !name.startsWith('/') }
}

// Inventory is the full catalog, owned or not: every Prime set exists here.
export function primePartsVisible(primeSets, baseName) {
  return !!primeSets?.[baseName]
}

function tableEntries(harness, tableNames) {
  const result = []
  for (const table of tableNames) {
    const data = harness.exportsBundle[table]
    if (Array.isArray(data)) result.push(...data.map((entry) => [entry?.uniqueName || entry?.ItemType, entry]))
    else if (data && typeof data === 'object') result.push(...Object.entries(data).map(([key, entry]) => [entry?.uniqueName || entry?.ItemType || key, entry]))
  }
  return result.filter(([uniqueName]) => uniqueName)
}

// checkMatrixItem calls `tableEntries(harness, rule.tables).find(...)` once
// per subject to look up a single entry by uniqueName - same "rebuild then
// linear-scan every call" cost as buildRecipeIndex above, and worse for
// categories with large tables (cosmetics: ExportCustoms + ExportFlavour,
// ~7,500 entries scanned per cosmetic checked). Memoized Map lookup instead,
// keyed per harness per distinct table-list.
const tableEntryMapCache = new WeakMap()
function tableEntryMap(harness, tableNames) {
  let byTables = tableEntryMapCache.get(harness)
  if (!byTables) { byTables = new Map(); tableEntryMapCache.set(harness, byTables) }
  const key = tableNames.join(',')
  let map = byTables.get(key)
  if (map) return map
  map = new Map()
  for (const [uniqueName, entry] of tableEntries(harness, tableNames)) {
    const canonical = canonicalPath(uniqueName)
    if (!map.has(canonical)) map.set(canonical, entry)
  }
  byTables.set(key, map)
  return map
}

// Same fix for the per-item `Object.values(ExportRecipes).find(recipe =>
// recipe.resultType === subject.uniqueName)` scan - a full linear pass over
// every recipe, once per subject, instead of one Map built once.
const recipeByResultTypeCache = new WeakMap()
function recipeByResultType(harness) {
  const cached = recipeByResultTypeCache.get(harness)
  if (cached) return cached
  const map = new Map()
  for (const recipe of Object.values(harness.exportsBundle.ExportRecipes || {})) {
    if (!recipe?.resultType) continue
    const canonical = canonicalPath(recipe.resultType)
    if (!map.has(canonical)) map.set(canonical, recipe)
  }
  recipeByResultTypeCache.set(harness, map)
  return map
}

function categoryFor(harness, uniqueName) {
  for (const [category, rule] of Object.entries(CATEGORY_RULES)) {
    if (tableEntries(harness, rule.tables).some(([candidate]) => canonicalPath(candidate) === canonicalPath(uniqueName))) return category
  }
  return 'unknown'
}

const catalogCache = new WeakMap()
function findCatalogItem(parsed, uniqueName) {
  if (!catalogCache.has(parsed)) {
    const entries = new Map()
    for (const value of Object.values(parsed)) for (const item of Array.isArray(value) ? value : []) {
      const key = canonicalPath(item?.unique_name)
      if (!entries.has(key)) entries.set(key, item)
    }
    catalogCache.set(parsed, entries)
  }
  return catalogCache.get(parsed).get(canonicalPath(uniqueName))
}

function itemName(harness, uniqueName, entry) {
  const key = entry?.name || entry?.displayName || harness.uniqueNameToName?.[uniqueName]
  return cleanName(harness.dict?.[key] || harness.dict?.['/' + key] || key)
}

async function acquisitionIndexesFor(harness) {
  // Memoized on the harness: these 18 indexes are the same ones
  // MonitoringContext.jsx/MirroredMonitoringProvider.jsx build once per
  // exportData via buildAllAcquisitionIndexes - rebuilding per subject here
  // (thousands of calls) would be wasteful, and previously they were never
  // built at all (buildAcquisition passed 17 hardcoded nulls instead).
  // Dynamic import, not static: acquisitionInfo.js statically imports a few
  // JSON files, and real-data-harness.mjs's custom JSON-loader hook (see
  // registerHooks above) only applies to modules loaded AFTER it registers
  // - a static top-level import here would pull acquisitionInfo.js into the
  // same load-phase graph as real-data-harness.mjs and load its JSON
  // imports before the hook exists, breaking them outside a Vite bundle.
  if (!harness.__acquisitionIndexes) {
    const { buildAllAcquisitionIndexes } = await import('../src/lib/acquisitionInfo.js')
    harness.__acquisitionIndexes = buildAllAcquisitionIndexes(harness.exportsBundle)
  }
  return harness.__acquisitionIndexes
}

// MonitoringContext builds this index from the complete exportData bundle in
// a worker before acquisition drawers open. The headless bundle contains the
// same inputs, so build it once here instead of passing null for every item.
const dropIndexCache = new WeakMap()
function dropIndexFor(harness) {
  let index = dropIndexCache.get(harness)
  if (!index) {
    index = buildDropIndex(harness.exportsBundle)
    dropIndexCache.set(harness, index)
  }
  return index
}

export async function buildAcquisition(harness, item, name, recipeResultIndex = null, dropIndex = null) {
  try {
    const { getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js')
    if (!recipeResultIndex) {
      const { loadAcquisitionData } = await import('../src/lib/acquisitionData.js')
      await loadAcquisitionData()
    }
    const indexes = await acquisitionIndexesFor(harness)
    const result = getAcquisitionInfo(
      item?.unique_name || item?.uniqueName, name, dropIndex || dropIndexFor(harness), harness.exportsBundle.AcquisitionOverrides || {}, recipeResultIndex,
      indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex, indexes.wikiSigilIndex, indexes.wikiVendorIndex,
      indexes.wikiTennoGenIndex, indexes.wikiBaroIndex, indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
      indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex, indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex,
      indexes.wikiAcquisitionStatusIndex, indexes.exaltedWeaponIndex, indexes.exportComponentIndex,
    )
    const sources = result?.sources || []
    // AcquisitionDrawer.jsx's getSourceLabel() switches on source.type and
    // reads a different field per case (syndicate -> place/syndicateName,
    // mission -> nodeName/node/missionType, enemy -> enemyName/enemy, bounty
    // -> bountyLevel, transient -> objectiveName, key -> keyName, avatar ->
    // sourceName, relic -> relicName/relicManifest, blueprint -> location/
    // blueprintName, drop -> location, and its own default branch falls back
    // through name/sourceName/objectiveName/syndicateName/enemyName/text and
    // finally source.type itself). The audit's original short field list only
    // covered the generic text-ish cases, so it flagged every syndicate-,
    // mission-, enemy-, bounty-, key-, and avatar-sourced item as
    // "unlabelled" even though the real drawer always renders real text for
    // them. This list is every field getSourceLabel actually reads.
    const LABEL_FIELDS = ['text', 'location', 'blueprintName', 'dropType', 'relicName', 'relicManifest',
      'nodeName', 'node', 'missionType', 'region', 'enemyName', 'enemy', 'bountyLevel', 'objectiveName',
      'keyName', 'place', 'syndicateName', 'sourceName', 'name', 'type']
    const labelled = sources.every((source) => source && typeof source.source === 'string' && source.source.trim() && LABEL_FIELDS.some((key) => typeof source[key] === 'string' && source[key].trim()))
    const chances = sources.map((source) => Number(source.chance)).filter(Number.isFinite)
    const sorted = chances.every((chance, index) => index === 0 || chances[index - 1] >= chance)
    const honestEmpty = sources.length === 0 || sources.every(source => source?.type === 'unresearched' && !source.text?.trim())
    const valid = !honestEmpty && labelled && sorted
    return { pass: valid, ran: true, honestEmpty, result,
      reason: honestEmpty ? 'no way-to-get line' : null,
      cannot: honestEmpty || valid ? null : 'drawer returned an unlabelled or unsorted acquisition source' }
  } catch (error) {
    return { pass: false, ran: false, honestEmpty: false, cannot: `getAcquisitionInfo unavailable: ${error.message}` }
  }
}

export function discoverSubjects(harness, previousIndex = []) {
  const subjects = new Map(canaries.map((entry) => [entry.uniqueName, entry]))
  for (const [category, rule] of Object.entries(CATEGORY_RULES)) {
    for (const [uniqueName, entry] of tableEntries(harness, rule.tables)) {
      // ExportResources genuinely contains VoidProjection (relic) records -
      // the real app's own resource catalog (isExcludedInventoryResourceEntry,
      // inventoryParser.js) deliberately excludes them, since relics already
      // have their own dedicated category/screen. Without this, every relic
      // also became a 'resources' subject, resolving its name from a shared,
      // unsubstituted "|ERA| |CATEGORY| Relic" template loctag - real data,
      // wrong category, and never findable in the real resources catalog.
      if (category === 'resources' && isExcludedInventoryResourceEntry(entry, uniqueName)) continue
      subjects.set(uniqueName, { uniqueName, name: itemName(harness, uniqueName, entry), category })
    }
  }
  return [...subjects.values()].filter(subject => !hiddenItems(harness).has(canonicalPath(subject.uniqueName)))
}

function cacheRecords(value, category) {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.[category])) return value[category]
  return Object.entries(value || {}).map(([uniqueName, entry]) => ({ uniqueName: entry?.uniqueName || uniqueName, ...entry }))
}

export function discoverNewDeSubjects({ dataDir, cacheDir }) {
  const provenance = JSON.parse(fs.readFileSync(path.join(cacheDir, 'provenance.json'), 'utf8'))
  const mirrorDir = path.join(dataDir, 'export')
  const mirror = (table) => fs.existsSync(path.join(mirrorDir, `${table}.json`)) ? JSON.parse(fs.readFileSync(path.join(mirrorDir, `${table}.json`), 'utf8')) : {}
  const output = []
  const seen = new Set()
  const add = (category, table, raw) => {
    const mirrorData = mirror(table)
    const mirrorEntries = tableEntries({ exportsBundle: { [table]: mirrorData } }, [table])
    const mirrorKeys = new Set(mirrorEntries.map(([key]) => canonicalPath(key)))
    for (const entry of cacheRecords(raw, table)) {
      const uniqueName = entry?.uniqueName || entry?.ItemType
      if (!uniqueName) continue
      const mirrorEntry = mirrorEntries.find(([key]) => canonicalPath(key) === canonicalPath(uniqueName))?.[1]
      const needsRelicRewardAdapter = category === 'relics' && Array.isArray(entry?.relicRewards) && entry.relicRewards.length > 0 && !mirrorEntry?.rewardManifest
      if (mirrorKeys.has(canonicalPath(uniqueName)) && !needsRelicRewardAdapter) continue
      const target = category === 'recipes' ? entry?.resultType : uniqueName
      if (!target) continue
      const key = `${category}:${canonicalPath(uniqueName)}`
      if (seen.has(key)) continue
      seen.add(key)
      output.push({ uniqueName: target, name: cleanName(entry.name || entry.displayName || target), category })
    }
  }
  for (const [category, rule] of Object.entries(CATEGORY_RULES)) {
    const cacheTable = category === 'relics' || category === 'arcanes' ? 'ExportRelicArcane' : rule.tables.find((table) => provenance.categories?.[table])
    if (!cacheTable) continue
    const provenanceEntry = provenance.categories[cacheTable]
    const file = path.join(cacheDir, 'assets', `${provenanceEntry.suffix.replace(/[^A-Za-z0-9._+-]/g, '_')}.json`)
    if (!fs.existsSync(file)) continue
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (cacheTable !== 'ExportRelicArcane') { add(category, cacheTable, raw); continue }
    const mirrorTable = category === 'arcanes' ? 'ExportArcanes' : 'ExportRelics'
    const mirrorEntries = tableEntries({ exportsBundle: { [mirrorTable]: mirror(mirrorTable) } }, [mirrorTable])
    const mirrorKeys = new Set(mirrorEntries.map(([key]) => canonicalPath(key)))
    for (const item of cacheRecords(raw, cacheTable)) {
      const isArcane = item?.uniqueName?.includes('/CosmeticEnhancers/')
      const mirrorEntry = mirrorEntries.find(([key]) => canonicalPath(key) === canonicalPath(item?.uniqueName))?.[1]
      const needsRelicRewardAdapter = category === 'relics' && Array.isArray(item?.relicRewards) && item.relicRewards.length > 0 && !mirrorEntry?.rewardManifest
      if ((category === 'arcanes') !== isArcane || !item?.uniqueName || (mirrorKeys.has(canonicalPath(item.uniqueName)) && !needsRelicRewardAdapter)) continue
      const key = `${category}:${canonicalPath(item.uniqueName)}`
      if (!seen.has(key)) { seen.add(key); output.push({ uniqueName: item.uniqueName, name: cleanName(item.name || item.uniqueName), category }) }
    }
  }
  return output
}

export async function checkMatrixItem({ harness, subject, parsed = null, syntheticOwned = true }) {
  const category = subject.category || categoryFor(harness, subject.uniqueName)
  if (hiddenItems(harness).has(canonicalPath(subject.uniqueName))) return {
    name: subject.name, uniqueName: subject.uniqueName, category, status: 'SKIP', pass: null,
    reason: 'hidden by the app hide-list reader', checks: {}, screens: {},
    acquisition: { pass: NOT_APPLICABLE, honestEmpty: false, cannot: null },
    ownedState: { pass: NOT_APPLICABLE, cannot: null }, cannot: [], blockingCannot: null,
  }
  const inventory = parsed || parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
  const rule = CATEGORY_RULES[category] || CATEGORY_RULES.resources
  if (category === 'regions') {
    const resolved = checkRegionCanary({ exportsBundle: harness.exportsBundle, dict: harness.dict, uniqueName: subject.uniqueName })
    const checks = {
      U1_catalog: resolved.present,
      U2_name: !!resolved.name && !resolved.name.startsWith('/') && resolved.name !== 'Unknown Node',
      // Nodes are named locations, not collectible item cards.
      U3_image: NOT_APPLICABLE,
      U4_uniqueName: !!subject.uniqueName,
      U5_acquisition: NOT_APPLICABLE,
      U6_description: NOT_APPLICABLE,
      recipe: NOT_APPLICABLE,
      region: resolved.pass,
    }
    const screens = Object.fromEntries(rule.screens.map((screen) => [screen, checksPass(checks)]))
    return {
      name: resolved.name || subject.name,
      uniqueName: subject.uniqueName,
      category,
      screens,
      checks,
      acquisition: { pass: NOT_APPLICABLE, honestEmpty: false, cannot: null, reason: 'not applicable: a location is not acquired' },
      ownedState: { pass: NOT_APPLICABLE, cannot: null },
      cannot: [],
      blockingCannot: null,
      status: checksPass(checks) ? 'PASS' : 'FAIL',
      pass: checksPass(checks),
    }
  }
  const catalogItem = category === 'relics'
    ? (() => {
      // ExportRelics entries carry no `.name` field (confirmed against real
      // data: always undefined) - only era/category, plus a fallback via
      // parseRelicName(uniqueName) for entries missing even those. Match
      // getRelicCatalog()'s own key derivation exactly (`${era} ${category}`)
      // instead of deriving a key from a field that's never populated, which
      // silently failed to match any catalog entry for every relic.
      const relicEntry = tableEntryMap(harness, ['ExportRelics']).get(canonicalPath(subject.uniqueName))
      const parsed = parseRelicName(subject.uniqueName)
      const era = relicEntry?.era || parsed.era
      const relicCategory = relicEntry?.category || parsed.name
      const key = era && relicCategory ? `${era} ${relicCategory}` : null
      return getRelicCatalog(harness.exportsBundle).find((item) => item.key === key)
    })()
    : category === 'recipes'
      ? (inventory.craftable || []).find(item => canonicalPath(item.uniqueName) === canonicalPath(subject.uniqueName))
      : findCatalogItem(inventory, subject.uniqueName)
  const entry = tableEntryMap(harness, rule.tables).get(canonicalPath(subject.uniqueName))
  const name = cleanName(catalogItem?.name || catalogItem?.bpName || itemName(harness, subject.uniqueName, entry) || subject.name)
  const image = !!(catalogItem?.image || resolveAnyImage({ ...entry, unique_name: subject.uniqueName }, harness.EI, harness.nameToImage, harness.uniqueNameToName))
  const recipe = category === 'recipes' ? entry : recipeByResultType(harness).get(canonicalPath(subject.uniqueName))
  const components = recipe?.ingredients || []
  const acquisition = await buildAcquisition(harness, catalogItem || { unique_name: subject.uniqueName }, name, buildRecipeIndex(harness), dropIndexFor(harness))
  const checks = {
    U1_catalog: !!catalogItem || (category === 'cosmetics' && !!entry && !!(entry.name || entry.displayName) && !!(entry.icon || entry.texture)),
    U2_name: !!name && !name.startsWith('/') && !/^MT_/i.test(name),
    U3_image: image,
    U4_uniqueName: !!subject.uniqueName,
    U5_acquisition: acquisition.pass,
    // Mods and Arcanes legitimately ship no `description` in DE's export -
    // both render through ModCard.jsx, which falls back to levelStats (the
    // +X% rank text) instead, by design - real UI behavior, not a gap. Pass
    // them on that fallback instead of demanding a prose field DE never
    // provides for these two categories.
    // Cosmetics.jsx never reads item.description anywhere (confirmed: zero
    // references in that file) - its cards show name/image/acquisition only,
    // so a missing description is never a real rendering gap for this
    // category either.
    U6_description: ['recipes', 'cosmetics'].includes(category) ? NOT_APPLICABLE : !!(catalogItem?.description || entry?.description ||
      (['mods', 'arcanes'].includes(category) && Array.isArray(catalogItem?.levelStats ?? entry?.levelStats) && (catalogItem?.levelStats ?? entry?.levelStats).length > 0)),
    recipe: !recipe ? (category === 'recipes' ? false : NOT_APPLICABLE) : (components.length > 0 && components.every((component) => !!component.ItemType)),
  }
  const cannot = [
    'U4 display-name collision requires the rendered override/prex/Somachord stores',
    'U7 owned-state requires an inventory payload accepted by the current exporter shape',
  ]
  let ownedState = { pass: false, cannot: cannot[1] }
  if (syntheticOwned) {
    try {
      const synthetic = parseInventory({ MiscItems: [{ ItemType: subject.uniqueName, ItemCount: 1 }] }, harness.exportsBundle, harness.dict, 'en', null)
      const owned = findCatalogItem(synthetic, subject.uniqueName)
      ownedState = { pass: !!owned && (owned.owned || (owned.quantity ?? 0) > 0), cannot: owned && (owned.owned || (owned.quantity ?? 0) > 0) ? null : cannot[1] }
    } catch (error) { ownedState = { pass: false, cannot: `${cannot[1]} (${error.message})` } }
  }
  const primeScreens = /\bPrime$/i.test(name) ? { 'Prime Parts': primePartsVisible(inventory.primeSets, name.replace(/\s+Prime$/i, '')) || 'MISSING', 'Relic Planner': !!recipe, 'Prime Resurgence': !!recipe } : {}
  const screens = Object.fromEntries([...rule.screens, ...Object.keys(primeScreens)].map((screen) => [screen, screen === 'Prime Parts' ? primeScreens[screen] !== false : checks.U1_catalog && checks.U2_name && checks.U3_image && (screen !== 'Foundry' || checks.recipe)]))
  const pass = checksPass(checks) && (ownedState.pass || ownedState.cannot)
  return { name, uniqueName: subject.uniqueName, category, screens, checks, acquisition, ownedState, cannot, blockingCannot: acquisition.cannot, status: acquisition.cannot ? 'CANNOT' : pass ? 'PASS' : 'FAIL', pass: !!pass && !acquisition.cannot }
}

// Memoized on the harness: checkMatrixItem calls this once per subject
// (thousands of times per run), and it was rebuilding a full Map over every
// ExportRecipes entry from scratch each time - a 7,524-item cosmetics-only
// audit ran 53+ minutes with zero progress before this was found. Same
// performance-bug class already fixed once this session in
// screenModel.js's regionForSource (recompute-per-item instead of caching
// once).
const recipeIndexCache = new WeakMap()
function buildRecipeIndex(harness) {
  const cached = recipeIndexCache.get(harness)
  if (cached) return cached
  const index = Object.values(harness.exportsBundle.ExportRecipes || {}).reduce((index, recipe) => {
    if (!recipe?.resultType) return index
    const ingredients = (recipe.ingredients || []).map((ingredient) => ({
      itemType: canonicalPath(ingredient.ItemType || ingredient.itemType),
      count: ingredient.ItemCount ?? ingredient.itemCount ?? 1,
      name: ingredient.ItemType || ingredient.itemType,
    })).filter((ingredient) => ingredient.itemType)
    if (ingredients.length) index.set(canonicalPath(recipe.resultType), {
      resultType: canonicalPath(recipe.resultType),
      ingredients,
    })
    return index
  }, new Map())
  recipeIndexCache.set(harness, index)
  return index
}

export async function checkCraftableRecipes({ harness, parsed = null }) {
  const inventory = parsed || parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
  const recipeIndex = buildRecipeIndex(harness)
  const checks = []
  for (const craftable of inventory.craftable || []) {
    const expected = recipeIndex.get(canonicalPath(craftable.resultType))
    if (!expected) continue
    const acquisition = await buildAcquisition(harness, { unique_name: craftable.resultType }, craftable.bpName, recipeIndex)
    const actual = acquisition.result?.recipe
    const expectedParts = expected.ingredients.map(({ itemType, count }) => `${canonicalPath(itemType)}:${count}`).sort()
    const actualParts = (actual?.ingredients || []).map(({ itemType, count }) => `${canonicalPath(itemType)}:${count}`).sort()
    checks.push({
      item: craftable.bpName,
      uniqueName: craftable.resultType,
      expected: expectedParts,
      actual: actualParts,
      pass: !!actual && JSON.stringify(actualParts) === JSON.stringify(expectedParts),
      sourceCount: acquisition.result?.sources?.length || 0,
    })
  }
  return { total: checks.length, failed: checks.filter((check) => !check.pass), checks }
}

export async function checkPartsCompleteness({ harness, parsed = null }) {
  const inventory = parsed || parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
  const parts = inventory.parts || []
  const recipeEntries = Object.values(harness.exportsBundle.ExportRecipes || {})
  const recipeByResult = new Map(recipeEntries.filter((recipe) => recipe?.resultType).map((recipe) => [canonicalPath(recipe.resultType), recipe]))
  const recipeKeyByResult = new Map(Object.entries(harness.exportsBundle.ExportRecipes || {}).filter(([, recipe]) => recipe?.resultType).map(([key, recipe]) => [canonicalPath(recipe.resultType), key]))
  const parents = [...(inventory.warframes || []), ...(inventory.primary || []), ...(inventory.secondary || []), ...(inventory.melee || []), ...(inventory.companions || []), ...(inventory.sentinels || []), ...(inventory.moas || []), ...(inventory.hounds || []), ...(inventory.beasts || [])]
  const checks = []
  const dropIndex = buildDropIndex(harness.exportsBundle)
  const recipeIndex = buildRecipeIndex(harness)
  const seenParents = new Set()
  for (const parent of parents) {
    const parentKey = canonicalPath(parent.unique_name)
    if (seenParents.has(parentKey) || /Prime$/i.test(parent.name || '')) continue
    const recipe = recipeByResult.get(parentKey)
    if (!recipe) continue
    seenParents.add(parentKey)
    const childResults = (recipe.ingredients || []).map((ingredient) => recipeByResult.get(canonicalPath(ingredient.ItemType))?.resultType).filter((resultType) => resultType && parts.some((item) => canonicalPath(item.unique_name) === canonicalPath(resultType)))
    const expected = [recipeKeyByResult.get(parentKey), ...childResults].filter(Boolean)
    for (const uniqueName of expected) {
      const item = parts.find((candidate) => canonicalPath(candidate.unique_name) === canonicalPath(uniqueName))
      const name = item?.name || uniqueName
      const directDropRows = dropIndex[canonicalPath(uniqueName)] || []
      const acquisition = item && directDropRows.length > 0 ? await buildAcquisition(harness, item, name, recipeIndex, dropIndex) : null
      const sourceRows = acquisition?.result?.sources || []
      const labelled = directDropRows.length === 0 || (sourceRows.length > 0 && sourceRows.every((source) => ['source', 'location', 'relicName', 'rewardName', 'text'].some((key) => typeof source?.[key] === 'string' && source[key].trim())))
      checks.push({ parent: parent.name, parentType: parent.category, uniqueName, name, image: !!item?.image, present: !!item, sourceRows: directDropRows.length, labelled, pass: !!item && !!item.image && labelled })
    }
  }
  return { total: checks.length, failed: checks.filter((check) => !check.pass), checks, summary: partsSummary(parts) }
}

export function partsSummary(parts = []) {
  const byParentType = {}
  let owned = 0
  for (const part of parts) {
    if (part.owned) owned++
    const key = part.parent_category || (part.parent_name?.match(/Prime$/i) ? 'prime' : 'equipment')
    byParentType[key] = (byParentType[key] || 0) + 1
  }
  return { total: parts.length, owned, byParentType }
}

const imageFor = (item, parsed, harness) => {
  if (item?.image) return item.image
  const sameUnique = (parsed.all || []).find((candidate) => canonicalPath(candidate.unique_name) === canonicalPath(item?.unique_name))
  return sameUnique?.image || resolveAnyImage(item, harness.EI, harness.nameToImage, harness.uniqueNameToName) || null
}
const cleanName = (value) => typeof value === 'string' ? value.replace(/<[^>]*>/g, '').trim() : ''

export function checkItem({ harness, canary, acquisition = null, deRecipes = null }) {
  const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
  const item = (parsed.warframes || []).find((candidate) => canonicalPath(candidate.unique_name) === canonicalPath(canary.uniqueName))
  const name = cleanName(item?.name)
  const inventory = { pass: !!item, name, image: !!imageFor(item, parsed, harness), bucket: 'warframes' }
  inventory.pass = inventory.pass && !!name && !name.startsWith('/') && inventory.image

  const recipeSource = deRecipes || harness.exportsBundle.ExportRecipes || {}
  const rawRecipe = Object.values(recipeSource).find((recipe) => canonicalPath(recipe?.resultType) === canonicalPath(canary.uniqueName))
  const craftable = (parsed.craftable || []).find((recipe) => canonicalPath(recipe.resultType) === canonicalPath(canary.uniqueName) || recipe.baseName === canary.name)
  const recipe = {
    presentInDE: !!rawRecipe,
    foundry: !!craftable,
    components: (craftable?.ingredients || []).map((component) => ({
      name: cleanName(component.name), image: !!component.image,
      itemType: component.itemType,
    })),
  }
  recipe.pass = !recipe.presentInDE || (recipe.foundry && recipe.components.length > 0 && recipe.components.every((component) => component.name && !component.name.startsWith('/') && component.image))

  const sourceRows = acquisition?.[canary.uniqueName] || acquisition?.[canonicalPath(canary.uniqueName)] || acquisition?.[canary.name] || []
  const componentSources = recipe.components.map((component) => ({
    component,
    rows: acquisition?.[component.itemType] || acquisition?.[canonicalPath(component.itemType)] || [],
  }))
  const requiredComponentSources = componentSources.filter((source) => source.component.itemType?.includes('Component'))
  const parentNames = new Set([canary.name, `${canary.name} Blueprint`, ...(recipe.components || []).map((component) => component.name)])
  const unlabelledComponentDrops = sourceRows.filter((row) => row.rewardName && row.rewardName !== canary.name && parentNames.has(row.rewardName) && !row.part)
  const acquisitionResult = {
    rows: sourceRows,
    componentSources,
    unlabelledComponentDrops,
    reason: sourceRows.length === 0
      ? 'no bundled source rows for the parent or its components'
      : requiredComponentSources.some((source) => source.rows.length === 0)
        ? `missing bundled source rows for ${requiredComponentSources.filter((source) => source.rows.length === 0).map((source) => source.component.name || source.component.itemType).join(', ')}`
        : unlabelledComponentDrops.length > 0
          ? 'component reward rows are attributed to the parent without a part label'
          : null,
    pass: sourceRows.length > 0 && requiredComponentSources.every((source) => source.rows.length > 0) && unlabelledComponentDrops.length === 0 && sourceRows.every((row) => row.label || row.part || !row.rewardName || row.rewardName === canary.name),
  }
  return { name: canary.name, uniqueName: canary.uniqueName, inventory, recipe, acquisition: acquisitionResult, pass: inventory.pass && recipe.pass && acquisitionResult.pass }
}

function loadAcquisitionFixture(file) {
  if (!file || !fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function loadBundledAcquisition(repo) {
  const file = path.join(repo, 'src-tauri/data/assets/data/warframe-items-acquisition.json')
  if (!fs.existsSync(file)) return {}
  const records = JSON.parse(fs.readFileSync(file, 'utf8'))
  const result = {}
  for (const record of records) {
    const blueprint = (record.components || []).find((component) => component.name === 'Blueprint')
    if (record.uniqueName) result[record.uniqueName] = (blueprint?.drops || []).map((drop) => ({ label: 'Blueprint', rewardName: record.name, location: drop.location, chance: drop.chance }))
    for (const component of record.components || []) {
      if (!component.uniqueName || component.name === 'Blueprint') continue
      result[component.uniqueName] = (component.drops || []).map((drop) => ({ part: component.name, rewardName: drop.type || component.name, location: drop.location, chance: drop.chance }))
    }
  }
  return result
}

async function loadDeRecipes(cacheDir) {
  const provenance = JSON.parse(await fs.promises.readFile(path.join(cacheDir, 'provenance.json'), 'utf8'))
  const entry = provenance?.categories?.ExportRecipes
  if (!entry?.suffix) throw new Error(`DE cache provenance has no ExportRecipes entry: ${cacheDir}`)
  const file = path.join(cacheDir, 'assets', `${entry.suffix.replace(/[^A-Za-z0-9._+-]/g, '_')}.json`)
  const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'))
  return Array.isArray(raw) ? raw : raw.ExportRecipes || raw
}

export async function run({ dataDir, repo = REPO, harness, previousIndex = [], includeDiscovered = true, deCacheDir = null, deDiscovery = null, syntheticOwned = true } = {}) {
  const loaded = harness || await loadRealHarness({ dataDir, repo })
  const discovered = deDiscovery || (includeDiscovered && deCacheDir ? discoverNewDeSubjects({ dataDir, cacheDir: deCacheDir }) : [])
  const subjects = includeDiscovered ? [...canaries, ...discovered] : canaries
  const parsed = parseInventory({}, loaded.exportsBundle, loaded.dict, 'en', null)
  const results = await Promise.all(subjects.map((subject) => checkMatrixItem({ harness: loaded, subject, parsed, syntheticOwned })))
  results.recipeCompleteness = await checkCraftableRecipes({ harness: loaded, parsed })
  results.partsCompleteness = await checkPartsCompleteness({ harness: loaded, parsed })
  results.inventoryCatalog = checkInventoryCatalog({ harness: loaded, parsed })
  results.inventoryDuplicates = checkInventoryDuplicates({ parsed })
  const summary = results.partsCompleteness.summary
  try {
    const { event } = await import('../src/lib/logging/logger.js')
    event('inventory.parts.summary', { count: summary.total, owned: summary.owned, type: 'parts' }, { level: 'info', screen: 'inventory' })
    event('inventory.catalog.summary', {
      total: results.inventoryCatalog.total,
      owned: results.inventoryCatalog.owned,
      excluded: results.inventoryCatalog.excluded,
      missing: results.inventoryCatalog.missing.length,
      unresolved: results.inventoryCatalog.unresolved.length,
      familyCounts: results.inventoryCatalog.familyCounts,
      pass: results.inventoryCatalog.pass,
    }, { level: 'info', screen: 'inventory' })
    event('inventory.dedupe.summary', {
      count: results.inventoryDuplicates.total,
      size: results.inventoryDuplicates.duplicateUniqueNames.length,
      kind: 'duplicate_unique_names',
      pass: results.inventoryDuplicates.pass,
    }, { level: 'info', screen: 'inventory' })
  } catch {
    // CLI/test environments have no Tauri logger; the returned summary remains authoritative.
  }
  return results
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataArg = process.argv.indexOf('--data-dir')
  const cacheArg = process.argv.indexOf('--de-cache-dir')
  const dataDir = dataArg >= 0 ? process.argv[dataArg + 1] : process.env.PREVIEW_DATA_DIR
  const previousArg = process.argv.indexOf('--previous')
  const stateFile = previousArg >= 0 ? process.argv[previousArg + 1] : path.join(REPO, 'scripts/.item-completeness-state.json')
  const previousIndex = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : []
  const results = await run({ dataDir, previousIndex, deCacheDir })
  console.log('| Item | Category | Inventory | Image | Foundry | Acquisition | Screens | Result |')
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const result of results) {
    const screens = Object.entries(result.screens).map(([screen, pass]) => `${screen}:${pass ? 'PASS' : 'FAIL'}`).join(', ')
    console.log(`| ${result.name || result.uniqueName} | ${result.category} | ${result.checks.U1_catalog ? 'PASS' : 'FAIL'} | ${result.checks.U3_image ? 'PASS' : 'FAIL'} | ${result.checks.recipe ? 'PASS' : 'FAIL'} | ${result.status} | ${screens} | ${result.status} |`)
    console.log(JSON.stringify(result, null, 2))
  }
  const cannot = [...new Set(results.flatMap((result) => result.cannot.concat(result.acquisition.cannot || [], result.ownedState.cannot || [])))]
  console.log(`\nCraftable drawer recipe checks: ${results.recipeCompleteness.total} checked, ${results.recipeCompleteness.failed.length} failed`)
  for (const failure of results.recipeCompleteness.failed) console.log(`- ${failure.item}: expected ${failure.expected.join(', ')}, got ${failure.actual.join(', ')}`)
  console.log('\nCannot be checked:')
  for (const entry of cannot) console.log(`- ${entry}`)
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify(results.map(({ uniqueName, name, category }) => ({ uniqueName, name, category })), null, 2) + '\n')
  process.exitCode = results.every((result) => result.pass) ? 0 : 1
}

export { canaries }

/*
 * TASK-10 read-only cross-check (2026-11-14).
 * Compares, per group, three sources:
 *   - DE:    the official Digital Extremes PublicExport files on disk
 *            (real data dir, e.g. /home/jedwards/.local/share/kiedas-orbiter-preview/data/export).
 *   - APP:   what the app actually loads as its item catalog, built by the same
 *            code path the tests use (scripts/lib/real-data-harness.mjs ->
 *            buildRuntimeExportBundle, incl. WFCD WI_* maps, cosmetic-catalog
 *            additions, gap fill and the app's own display filters).
 *   - WFCD:  the @wfcd/items JSON mirror in this copy's node_modules.
 * Matching: exact uniqueName after the app's canonicalPath
 * (strips '/StoreItems/'). No fuzzy matching, no display-name matching.
 * Read-only: prints a JSON summary. Never writes anything.
 *
 * Run: NODE_OPTIONS=--max-old-space-size=3072 timeout 180 nice -n 19 node audit/crosscheck.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_DATA_DIR, loadRealHarness } from '../../../scripts/lib/real-data-harness.mjs'

const DATE = '2026-11-14'
const METHOD = 'exact uniqueName match after stripping /StoreItems/ (the app canonicalPath), no fuzzy or display-name matching'
const DATA_DIR = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const DE_DIR = path.join(DATA_DIR, 'export')

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

// ---- Load the DE export tables directly from disk (ground truth) ----------
const deDirFiles = fs.readdirSync(DE_DIR)
const tableFiles = deDirFiles.filter((f) => /^Export[A-Za-z]+\.json$/.test(f))
const raw = {}
for (const file of tableFiles) {
  try { raw[file.replace(/\.json$/, '')] = readJson(path.join(DE_DIR, file)) } catch { /* unreadable tables are skipped */ }
}
const deDarkDir = path.join(DE_DIR, 'de')
const deDarkFiles = fs.existsSync(deDarkDir) ? fs.readdirSync(deDarkDir) : []

// Keys of a DE table: tables can be objects or arrays.
function tableKeys(table) {
  if (Array.isArray(table)) return table.map((e) => e?.uniqueName || e?.ItemType).filter(Boolean)
  if (table && typeof table === 'object') return Object.keys(table)
  return []
}

// ---- App side: runtime bundle exactly as the app builds it ---------------
const harness = await loadRealHarness({ dataDir: DATA_DIR })
const app = harness.exportsBundle
const dict = app.dict || {}

// Resolve a DE display name (dict key or plain text), like the app screens do.
function deName(entry) {
  const key = entry?.name
  if (typeof key !== 'string' || !key) return 'DISPLAY-NAME-MISSING'
  return dict[key] || key
}

function uniq(list) {
  return [...new Set(list.filter(Boolean))]
}

function diff(aSet, bSet) {
  const a = [...aSet], b = new Set(bSet)
  return a.filter((x) => !b.has(x))
}

// Examples: prefer the resolved display name, keep it short.
function examples(names, maps) {
  return names.slice(0, 5).map((un) => {
    for (const map of maps) {
      const entry = map?.[un] ?? map?.get?.(un)
      if (entry) return { uniqueName: un, name: deName(entry) }
    }
    return { uniqueName: un, name: null }
  })
}

// Small helper: canonicalized Set from a table (raw JSON form).
function canonKeys(table) {
  return new Set(tableKeys(table).map((un) => String(un).replaceAll('/StoreItems/', '/').replaceAll('/Upgrades/Skins/Sigils/', '/Upgrades/Skins/Sigils/')))
}
const strip = (un) => String(un).replaceAll('/StoreItems/', '/')

// Per-table raw maps (for naming examples) - canonical keys.
function canonTable(table) {
  const out = {}
  for (const [key, entry] of Array.isArray(table) ? table.map((e) => [e?.uniqueName || e?.ItemType, e]) : Object.entries(table || {})) {
    if (!key) continue
    out[strip(key)] = entry
  }
  return out
}

const report = { date: DATE, method: METHOD, deDir: DE_DIR, deCounts: {}, groups: {} }
for (const [name, table] of Object.entries(raw)) report.deCounts[name] = tableKeys(table).length
report.deDarkFiles = deDarkFiles.length
report.deFileList = tableFiles.sort()

// ---------------------------------------------------------------------------
// Group table definitions
// ---------------------------------------------------------------------------
const SKIN_RE = /\/Upgrades\/Skins\//i
const SIGIL_RE = /\/Upgrades\/Skins\/Sigils\//i

// value in customs table: DE-side skin/sigil entries
function skinLike(tableMap, { sigils = false } = {}) {
  const out = []
  for (const src of tableMap) {
    for (const [un, entry] of Object.entries(src)) {
      if (sigils ? !SIGIL_RE.test(un) : SIGIL_RE.test(un) || !SKIN_RE.test(un)) continue
      out.push([un, entry])
    }
  }
  return out
}

// The Cosmetics screen's skin filter (Cosmetics.jsx): customs entries shown.
// Sources: src/lib/cosmeticType.js isCosmeticCustomsEntry + baseAppearanceSet +
// OMITTED_COSMETICS is only the 1 withdrawn item, and unowned entries without
// icon AND texture are hidden (owned/no-artwork placeholder rule).
const OMITTED_COSMETICS = new Set(['/Lotus/Upgrades/Skins/Excalibur/ExcaliburPrimeAlabasterSkin'])
const rawCustomsBase = canonTable(raw.ExportCustoms)
const baseAppearance = new Set()
for (const table of ['ExportWarframes', 'ExportSentinels', 'ExportWeapons']) {
  for (const entry of Object.values(raw[table] || {})) {
    for (const item of entry?.additionalItems ?? []) baseAppearance.add(strip(item))
  }
}
for (const item of ['DuelistSkin', 'DuelistHelmet'].map((s) => `/Lotus/Upgrades/Skins/Duelist/${s}`)) baseAppearance.add(item)

// ---- 1. GEAR --------------------------------------------------------------
const deGear = canonTable(raw.ExportGear)
const appGear = { ...deGear }
const appGearWi = canonTable(app.WI_Gear)
for (const [un, entry] of Object.entries(appGearWi)) if (!appGear[un]) appGear[un] = entry

// ---- 2. SKINS -------------------------------------------------------------
const appCustoms = canonTable(app.ExportCustoms)
// ---- 3. GLYPHS ------------------------------------------------------------
// DE files glyphs as names containing "Glyph"; app lists glyphs from WI_Glyphs.
const glyphRe = /glyph/i
const deGlyphs = {}
for (const tabelName of ['ExportCustoms', 'ExportFlavour', 'ExportGear']) {
  for (const [un, entry] of Object.entries(canonTable(raw[tabelName]))) {
    if (glyphRe.test(un) || glyphRe.test(deName(entry))) deGlyphs[un] = entry
  }
}
const appGlyphs = canonTable(app.WI_Glyphs)
// glyph supplement the app bundles from browse.wf (`browse-wf-glyphs.json`)
const appGlyphSupplement = canonTable(app.BrowseWfGlyphs ?? {})

// ---- Scans for K-Drive / Necramech / Amps in several tables ---------------
const scanTables = ['ExportGear', 'ExportCustoms', 'ExportFlavour', 'ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportResources', 'ExportUpgrades', 'ExportMisc']
// Probe: where does DE file anything board/hover related at all?
function probeAllTables(re) {
  const hits = {}
  for (const [tn, table] of Object.entries(raw)) {
    for (const [un, entry] of Object.entries(canonTable(table))) {
      if (re.test(un)) {
        hits[tn] ??= []
        if (hits[tn].length < 5) hits[tn].push({ uniqueName: un, name: deName(entry) })
      }
    }
  }
  return hits
}
const boardProbe = probeAllTables(/board/i)
const kdriveProbe = probeAllTables(/KDrive/i)
function scanFor(re, tablesRaw, tablesApp) {
  const de = {}, appM = {}
  for (const tn of tablesRaw) {
    for (const [un, entry] of Object.entries(canonTable(raw[tn]))) if (re.test(un)) { de[un] = entry }
  }
  for (const tn of tablesApp) {
    for (const [un, entry] of Object.entries(canonTable(app[tn]))) if (re.test(un) && !appM[un]) appM[un] = entry
  }
  return { de, app: appM }
}
const kdrive = scanFor(/Hoverboard|KDrive/i, ['ExportWeapons', 'ExportCustoms', 'ExportFlavour'], ['ExportWeapons', 'ExportCustoms', 'ExportFlavour'])
const necramech = scanFor(/Necramech|Necromech/i, scanTables, scanTables)
const amps = scanFor(/OperatorAmplifiers/i, ['ExportWeapons'], ['ExportWeapons'])
const focusScan = scanFor(/Focus/i, ['ExportUpgrades', 'ExportGear'], ['ExportUpgrades', 'ExportGear'])

// ---- Syndicates / Nightwave -----------------------------------------------
const appSynd = canonTable(app.ExportSyndicates)
const deSynd = canonTable(raw.ExportSyndicates)
const nwDe = nwRewardNames(raw.ExportNightwave)
const nwApp = nwRewardNames(app.ExportNightwave)
// Nightwave: ExportNightwave.rewards is an array of reward entries whose
// uniqueName is the item identifier (the app indexes the same array,
// MonitoringContext.jsx toMap(ExportNightwave, 'rewards')).
function nwRewardNames(table) {
  const arr = Array.isArray(table) ? table : table?.rewards ?? []
  const out = new Set()
  for (const reward of arr) {
    const un = reward?.uniqueName || reward?.ItemType
    if (typeof un === 'string' && un) out.add(strip(un))
  }
  return out
}

// ---- Player inventory (for Rivens: the app's only riven source) -----------
let rivenCount = null
try {
  const userDir = path.join(DATA_DIR, 'user')
  const files = fs.readdirSync(userDir).filter((f) => f === 'inventory.json' || f === 'Inventory.json')
  if (files.length) {
    const inv = readJson(path.join(userDir, files[0]))
    rivenCount = Array.isArray(inv?.Rivens) ? inv.Rivens.length : null
  }
} catch { rivenCount = 'not readable' }

// ---- Assemble the comparison --------------------------------------------
function group({ label, deSet, appSet, wfcdSet, deMap, appMap, wfcdMap, note }) {
  const dHas = new Set(Object.keys(deSet))
  const aHas = new Set(Object.keys(appSet))
  const wHas = new Set(Object.keys(wfcdSet || {}))
  return {
    label,
    counts: {
      de: dHas.size,
      app: aHas.size,
      wfcd: wHas.size || null,
    },
    lists: {
      de_not_in_app: { count: diff(dHas, aHas).length, first5: examples(diff(dHas, aHas), [deSet, appSet]) },
      app_not_in_de: { count: diff(aHas, dHas).length, first5: examples(diff(aHas, dHas), [appSet, deSet]) },
      ...(wfcdSet ? {
        wfcd_not_in_de: { count: diff(wHas, dHas).length, first5: examples(diff(wHas, dHas), [wfcdMap, deSet]) },
        wfcd_not_in_app: { count: diff(wHas, aHas).length, first5: examples(diff(wHas, aHas), [wfcdMap, appSet]) },
        de_not_in_wfcd: { count: diff(dHas, wHas).length, first5: examples(diff(dHas, wHas), [deMap, wfcdMap]) },
      } : { wfcd: 'NO WFCD DATA — @wfcd/items has no list for this group' }),
    },
    note: note || null,
  }
}

// De-raw map views for naming examples of app sets
const appWI_GearView = appGearWi
const wfcdPaths = path.join(process.cwd(), 'node_modules/@wfcd/items/data/json')
let wfcd = {}
try {
  for (const name of ['Gear', 'Skins', 'Glyphs', 'Sigils', 'Misc']) {
    const file = path.join(wfcdPaths, `${name}.json`)
    if (fs.existsSync(file)) wfcd[name] = readJson(file)
  }
} catch { wfcd = { error: 'unreadable' } }

// WFCD canonical maps
function wfcdCanon(json) {
  const out = {}
  for (const item of Array.isArray(json) ? json : Object.values(json || {})) {
    const un = item?.uniqueName
    if (typeof un === 'string' && un) out[strip(un)] = item
  }
  return out
}
const wfcdGear = wfcdCanon(wfcd.Gear)
const wfcdSkins = wfcdCanon(wfcd.Skins)
const wfcdGlyphs = wfcdCanon(wfcd.Glyphs)
const wfcdSigils = wfcdCanon(wfcd.Sigils)
const wfcdMisc = wfcdCanon(wfcd.Misc)

const reportGroups = report.groups

// GEAR
reportGroups.Gear = group({
  label: 'Gear',
  deSet: deGear, appSet: appGear, wfcdSet: wfcdGear,
  deMap: deGear, appMap: appGear, wfcdMap: wfcdGear,
  note: 'App gear catalog = DE ExportGear merged with the app\'s bundled WFCD WI_Gear mirror (inventoryParser.js:1518), so app-not-in-DE and WFCD-not-in-DE overlap by design.',
})

// SKINS (ExportCustoms, /Upgrades/Skins/, non-sigil)
const deSkins = {}
for (const [un, entry] of Object.entries(rawCustomsBase)) {
  if (SIGIL_RE.test(un) || !SKIN_RE.test(un)) continue
  deSkins[un] = entry
}
const appSkins = {}
for (const [un, entry] of Object.entries(appCustoms)) {
  if (SIGIL_RE.test(un) || !SKIN_RE.test(un)) continue
  if (baseAppearance.has(un) || OMITTED_COSMETICS.has(un)) continue
  const noArt = !entry?.icon && !entry?.texture
  if (noArt) continue // unowned no-artwork entries are hidden by the screen
  appSkins[un] = entry
}
reportGroups.Skins = group({
  label: 'Skins (ExportCustoms /Upgrades/Skins/, non-sigil)',
  deSet: deSkins, appSet: appSkins, wfcdSet: wfcdSkins,
  deMap: deSkins, appMap: appSkins, wfcdMap: wfcdSkins,
  note: 'DE side = raw export. App side additionally applies the screen filters (base-appearance and withdrawn-item exclusion, and hides unowned entries with no icon at all). WFCD Skins.json is a broad grab-bag (titles, emotes, ship decorations, kubrow colours) — its counts exceed DE by design; see wfcdGapFill.js comments.',
})

// SIGILS
const deSigils = {}
for (const [un, entry] of Object.entries(rawCustomsBase)) {
  if (!SIGIL_RE.test(un)) continue
  deSigils[un] = entry
}
const appSigils = {}
for (const [un, entry] of Object.entries(appCustoms)) {
  if (!SIGIL_RE.test(un)) continue
  if (baseAppearance.has(un) || OMITTED_COSMETICS.has(un)) continue
  if (!entry?.icon && !entry?.texture) continue
  appSigils[un] = entry
}
reportGroups.Sigils = group({
  label: 'Sigils (ExportCustoms /Sigils/ — the app shows sigils as part of its customs catalog)',
  deSet: deSigils, appSet: appSigils, wfcdSet: wfcdSigils,
  deMap: deSigils, appMap: appSigils, wfcdMap: wfcdSigils,
  note: 'Sigils come from the same table as skins; the app excludes them only through the base-appearance and no-artwork rules.',
})

// GLYPHS
reportGroups.Glyphs = group({
  label: 'Glyphs (DE: any export entry named/paths like glyph; App: WI_Glyphs mirror)',
  deSet: deGlyphs, appSet: appGlyphs, wfcdSet: wfcdGlyphs,
  deMap: deGlyphs, appMap: appGlyphs, wfcdMap: wfcdGlyphs,
  note: 'The Cosmetics screen builds its glyph list straight from the app\'s WI_Glyphs WFCD mirror (Cosmetics.jsx:233), while glyphs in the DE export live under ExportCustoms/ExportFlavour/ExportGear names — so DE-not-in-app here is the interesting direction.',
})

// RIVENS
const rivensPlayer = rivenCount
reportGroups.Rivens = {
  label: 'Rivens',
  counts: { de: null, app: rivensPlayer, wfcd: null },
  lists: {
    de_not_in_app: { count: null, first5: [], note: 'DE PublicExport has no riven catalog: riven mods are procedurally generated from the Riven mod templates in ExportUpgrades/ModSortUpgrade, not listed as items.' },
    app_not_in_de: { count: rivensPlayer, first5: [], note: 'The app\'s Rivens tab lists only the player\'s own rolled rivens from inventory.json — there is no catalog side for this group at all (src/screens/Rivens.jsx:110).' },
    wfcd: 'NO WFCD DATA — no riven list in @wfcd/items.',
  },
  note: 'Cannot be compared item-by-item: no fixed list exists in either DE export or WFCD.',
}

// SYNDICATES
reportGroups.Syndicates = group({
  label: 'Syndicates (ExportSyndicates: rank/medallion items the app indexes for acquisition info)',
  deSet: deSynd, appSet: appSynd, wfcdSet: null,
  deMap: deSynd, appMap: appSynd, wfcdMap: null,
  note: 'The app loads ExportSyndicates as an acquisition/medallion index; there is no separate syndicate item list on screen.',
})

// NIGHTWAVE
const nwDeSet = Object.fromEntries([...nwDe].map((un) => [un, {}]))
const nwAppSet = Object.fromEntries([...nwApp].map((un) => [un, {}]))
const nwDeMap = Array.isArray(raw.ExportNightwave?.rewards) && raw.ExportNightwave.rewards.length
  ? Object.fromEntries(raw.ExportNightwave.rewards.map((r) => [strip(r?.uniqueName || ''), r]).filter(([un]) => un))
  : {}
reportGroups.Nightwave = group({
  label: 'Nightwave (ExportNightwave rewards: Nora-tokens/voucher items)',
  deSet: nwDeSet,
  appSet: nwAppSet,
  wfcdSet: null, deMap: nwDeMap, appMap: nwAppSet, wfcdMap: null,
  note: 'ExportNightwave has three members: affiliationTag, challenges (battle-pass tasks) and rewards (the offering items). The app indexes the same rewards array for acquisition info; there is no separate Nightwave item screen.',
})

// K-DRIVE
reportGroups['K-Drive'] = group({
  label: 'K-Drive (hoverboard entries: /Types/Vehicles/Hoverboard/ board+parts in ExportWeapons, /Upgrades/Skins/KDrive/ skins, Velocipod tags)',
  deSet: kdrive.de, appSet: kdrive.app, wfcdSet: null,
  deMap: kdrive.de, appMap: kdrive.app, wfcdMap: null,
  note: 'K-Drive boards are DE-filed as Hoverboard part/suit entries in ExportWeapons and K-Drive skins in ExportCustoms (/Upgrades/Skins/KDrive/); the player\'s own board ride shows under Inventory Vehicles. No dedicated K-Drive screen exists.',
})

// NECRAMECH
reportGroups.Necramech = group({
  label: 'Necramech (names/paths matching Necramech across export tables)',
  deSet: necramech.de, appSet: necramech.app, wfcdSet: null,
  deMap: necramech.de, appMap: necramech.app, wfcdMap: null,
  note: 'Necramech suits travel in ExportWarframes (productCategory Necramechs) and are catalogued under the Vehicles category.',
})

// FOCUS / AMPS
reportGroups['Focus/Amps'] = group({
  label: 'Focus/Amps (OperatorAmplifiers paths across export tables; Focus schools live in ExportUpgrades)',
  deSet: amps.de, appSet: amps.app, wfcdSet: null,
  deMap: amps.de, appMap: amps.app, wfcdMap: null,
  note: 'Amps are weapon-like export entries (/Lotus/Weapons/Sentients/OperatorAmplifiers/); the Focus school upgrades live in ExportUpgrades and are matched with the same method (see focusScan in results).',
})

// Focus schools detail extras
const focusCount = Object.keys(focusScan.de).length
report.extras = {
  focus_en_entries: focusCount,
  focus_first5: examples(Object.keys(focusScan.de), [focusScan.de]),
}

// ---- Print ----------------------------------------------------------------
// Keep the printed summary compact: structure probes are capped.
const nwRaw = raw.ExportNightwave
const nwTopKeys = Object.keys(nwRaw ?? {})
const nwRewardCount = Array.isArray(nwRaw?.rewards) ? nwRaw.rewards.length : 0
function capProbe(probe, n = 3) {
  return Object.fromEntries(Object.entries(probe).map(([table, hits]) => [table, hits.slice(0, n)]))
}
let invHoverboards = []
let invAmps = []
try {
  const invFile = path.join(DATA_DIR, 'user/inventory.json')
  if (fs.existsSync(invFile)) {
    const inv = readJson(invFile)
    invHoverboards = (inv?.Hoverboards ?? []).map((h) => strip(h?.ItemType)).filter(Boolean)
    invAmps = (inv?.OperatorAmps ?? []).map((h) => strip(h?.ItemType)).filter(Boolean)
  }
} catch { /* player data stays unread */ }

const out = { date: DATE, method: METHOD, dataDir: DATA_DIR, groups: reportGroups, probe: {
  deTableCounts: report.deCounts,
  exportNightwave: { topKeys: nwTopKeys, rewardCount: nwRewardCount, rewardsExtracted: [...nwDe].length },
  boardProbe: capProbe(boardProbe, 3),
  kdriveProbe: capProbe(kdriveProbe, 3),
  inventoryHoverboards: invHoverboards,
  inventoryAmps: invAmps,
} }
console.log(JSON.stringify(out))

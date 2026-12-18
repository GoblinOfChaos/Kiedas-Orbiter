// The scheduled data check (updater design v2, stage 5). Runs every 3 hours on GitHub:
// watches every source, and when anything changed (or with --force) rebuilds the official
// item list, runs the drop, item, relic and Varzia checks, and writes one plain report.
// A report is posted only when it has findings that were not already posted.
//   node scripts/updater/scheduled-check.mjs --state-dir DIR --work DIR --out report.md [--force]
// Exit 0: post the report. Exit 3: nothing new to post.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_LIST = 40
const fingerprintOf = (text) => createHash('sha256').update(text).digest('hex')

// New and gone official entries by ID. Entries placed as hidden on purpose are left out.
export function entryChanges(previousIds, entries) {
  if (!previousIds) return { added: [], gone: [] }
  const before = new Set(previousIds)
  const shown = entries.filter((e) => e.place !== 'hidden')
  const now = new Set(entries.map((e) => e.uniqueName))
  return {
    added: shown.filter((e) => !before.has(e.uniqueName)).map((e) => ({ uniqueName: e.uniqueName, name: e.name || e.uniqueName })),
    gone: previousIds.filter((id) => !now.has(id)).map((id) => ({ uniqueName: id, name: id })),
  }
}

function section(lines, title, list, show = (x) => x) {
  if (!list?.length) return
  lines.push('', `### ${title} (${list.length})`)
  for (const x of list.slice(0, MAX_LIST)) lines.push('- ' + show(x))
  if (list.length > MAX_LIST) lines.push(`- and ${list.length - MAX_LIST} more`)
}

// The findings part decides whether to post; the date line is left out of the fingerprint.
export function buildReport(r) {
  const f = []
  section(f, 'Sources that changed', [...r.watch.changedFiles, ...r.watch.newFiles.map((n) => n + ' (new)'), ...r.watch.goneFiles.map((n) => n + ' (gone)')])
  section(f, 'Sources that could not be reached', r.unreachable)
  section(f, 'The new item list was thrown away and the last good one kept', r.rejected)
  section(f, 'New official entries', r.entries.added, (e) => `${e.name} — ${e.uniqueName}`)
  section(f, 'Official entries that disappeared', r.entries.gone, (e) => (e.name === e.uniqueName ? e.uniqueName : e.name + ' — ' + e.uniqueName))
  if (r.unsorted.was != null && r.unsorted.total > r.unsorted.was) f.push('', `### Unsorted new items went up from ${r.unsorted.was} to ${r.unsorted.total}`)
  section(f, 'Parts of the official drop page that could not be read', r.drops.unreadSections, (s) => `${s.section}: ${s.reason || ''}`.trim())
  section(f, 'Drops only on the official page (community list behind)', r.drops.onlyOfficial)
  section(f, 'Drops only in the community list (official page behind)', r.drops.onlyFan)
  section(f, 'Items only in the community list', r.items.onlyFan, (e) => `${e.name || '?'} — ${e.uniqueName}`)
  section(f, 'Relics only in the community list', r.relics.onlyFan)
  section(f, 'Relics only on the official page', r.relics.onlyOfficial)
  section(f, 'Relics whose contents differ', r.relics.contentsDiffer, (d) => `${d.relic}: official only [${d.onlyOfficial.join(', ')}], community only [${d.onlyFan.join(', ')}]`)
  const c = r.corrections
  section(f, 'Hidden-on-purpose entries that no longer match an official item', c?.hiddenMissing)
  section(f, 'Correction notes that stopped matching an official item', c?.newlyMissing, (n) => n.list + ': ' + n.key)
  section(f, 'Items with no official picture the app can fetch', r.pictures?.newlyNoPicture, (e) => `${e.name} — ${e.uniqueName}`)
  if (r.varzia.officialMissing) f.push('', "### Varzia's stock is missing from the official live data")
  section(f, "Varzia's stock only in the official live data", r.varzia.onlyOfficial)
  section(f, "Varzia's stock only in the community copy", r.varzia.onlyFan)
  const findings = f.join('\n').trim()
  const markdown = [`## Data check ${r.date}`, '', findings || 'Nothing new.', '', r.items.onlyOfficialCount == null ? 'Nothing changed, so the checks were skipped.' : `Unsorted new items: ${r.unsorted.total}. Official entries not in the community items list: ${r.items.onlyOfficialCount}.` + (c ? ` Correction notes checked: ${c.checked}, ${c.matchNothing} match no official item.` : '')].join('\n') + '\n'
  return { hasFindings: findings.length > 0, fingerprint: fingerprintOf(findings), markdown }
}

export function shouldPost(report, lastPostedFingerprint) {
  return report.hasFindings && report.fingerprint !== lastPostedFingerprint
}

// The official server answers 403 to data-centre addresses (GitHub's machines). Not a data problem.
export const isBlockedByOfficialServer = (e) => /HTTP 403/.test(String(e?.message))

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
}

async function run(args) {
  const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
  const stateDir = arg('--state-dir'); const work = arg('--work'); const out = arg('--out')
  if (!stateDir || !work || !out) { console.error('Usage: scheduled-check.mjs --state-dir DIR --work DIR --out FILE [--force] [--feed-out DIR]'); return 2 }
  await mkdir(stateDir, { recursive: true }); await mkdir(work, { recursive: true })
  const here = (p) => fileURLToPath(new URL(p, import.meta.url))
  const { fetchLiveIndexText, takeSnapshot, download } = await import('./official-snapshot.mjs')
  const { fetchSourceMarks, sourceMarkLines, compareIndex, WORLD_STATE_URL } = await import('./watcher.mjs')
  const { compareDropLists, FAN_DROP_LIST_URL, FAN_FACTIONS_URL } = await import('./drop-check.mjs')
  const { compareItemLists, compareRelics, FAN_ITEMS_BASE, FAN_ITEM_FILES } = await import('./item-check.mjs')
  const { readOfficialRecords, buildBundle } = await import('./build-bundle.mjs')
  const { readHiddenKeys } = await import('./loss-report.mjs')
  const { gate } = await import('./gatekeeper.mjs')
  const { parseDropTablesHtml } = await import('../../src/lib/deDropTables/parse.js')
  const { officialVaultTrader, compareVaultStock } = await import('../../src/lib/officialVaultTrader.js')

  const statePath = join(stateDir, 'state.json')
  const state = await readJson(statePath, {})
  const unreachable = []
  const getJson = async (url, label) => { try { const res = await fetch(url); if (!res.ok) throw new Error('HTTP ' + res.status); return await res.json() } catch { unreachable.push(label); return null } }

  let indexText
  try { indexText = await fetchLiveIndexText() } catch (e) {
    // shortcut: on a blocked machine the whole check is skipped, since nearly every check needs the official files; the home run covers it.
    if (isBlockedByOfficialServer(e)) { console.log('The official data server refuses this machine (HTTP 403). Official checks skipped here; the home run covers them.'); return 3 }
    throw e
  }
  const marks = await fetchSourceMarks()
  for (const [key, label] of [['dropPage', 'official drop page'], ['fanInfo', 'community drop list'], ['fanItemsRelease', 'community items list'], ['exportPlusCommit', 'export-plus item lists'], ['browseWf', 'browse.wf'], ['varziaStock', "official live data (Varzia's stock)"]]) {
    if (!marks[key]) unreachable.push(label)
  }
  const watch = compareIndex(indexText + '\n' + sourceMarkLines(marks), state.watch || null)
  const report = { date: new Date().toISOString().slice(0, 10), watch: state.watch ? watch : { changedFiles: [], newFiles: [], goneFiles: [] }, unreachable,
    entries: { added: [], gone: [] }, unsorted: { total: state.unsortedTotal ?? 0, was: state.unsortedTotal ?? null },
    drops: { unreadSections: [], onlyOfficial: [], onlyFan: [] }, items: { onlyFan: [], onlyOfficialCount: null },
    relics: { onlyFan: [], onlyOfficial: [], contentsDiffer: [] }, varzia: { officialMissing: false, onlyOfficial: [], onlyFan: [] } }

  const runChecks = args.includes('--force') || watch.changed || !state.watch
  if (runChecks) {
    // Official item list, built the same way as stage 2, honouring the hidden-on-purpose list.
    snapshot: {
    const sampleDir = join(work, 'official')
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    try {
      await takeSnapshot({ outDir: resolve(sampleDir), indexText, fetchBytes: async (url) => { await sleep(1000); return download(url) }, takenAt: new Date().toISOString() })
    } catch (e) {
      // Nothing half-downloaded is kept; the last good list stays and the report says why.
      unreachable.push('official data files (download failed: ' + String(e.message).slice(0, 120) + ')')
      break snapshot
    }
    const { table } = JSON.parse(await readFile(here('../../src-tauri/data/assets/data/updater-sorting-table.json'), 'utf8'))
    const kindRules = JSON.parse(await readFile(here('../../src-tauri/data/assets/data/updater-kind-rules.json'), 'utf8')).rules
    const hiddenKeys = await readHiddenKeys([here('../../src-tauri/data/assets/data/placeholder-exceptions.json')])
    const bundle = buildBundle({ records: await readOfficialRecords(sampleDir), table, hiddenKeys, kindRules })
    const verdict = gate({ previousIds: state.entryIds || null, next: bundle, unreadFiles: [], hiddenKeys })
    if (verdict.ok) {
      report.entries = entryChanges(state.entryIds || null, bundle.entries)
      report.unsorted.total = bundle.counts.byPlace.unsorted || 0
    } else report.rejected = verdict.reasons

    if (marks.dropPage) {
      const parsed = parseDropTablesHtml(marks.dropPage)
      report.drops.unreadSections = parsed.unreadSections || []
      const fan = await getJson(FAN_DROP_LIST_URL, 'community drop list (full)')
      const factions = await getJson(FAN_FACTIONS_URL, 'community faction list')
      if (fan) {
        const skipPlaces = new Set(Object.values(factions?.syndicates || {}).flat().map((row) => row.place))
        Object.assign(report.drops, compareDropLists(parsed.sections, fan, { skipPlaces }))
      }
      const fanItems = []; let fanRelics = null
      for (const name of FAN_ITEM_FILES) {
        const list = await getJson(FAN_ITEMS_BASE + name + '.json', 'community items list: ' + name)
        if (list) { fanItems.push(...list); if (name === 'Relics') fanRelics = list }
      }
      const items = compareItemLists(bundle.entries, fanItems)
      report.items = { onlyFan: items.onlyFan, onlyOfficialCount: items.onlyOfficial.length }
      if (fanRelics) report.relics = compareRelics(parsed.sections.relicRewards, fanRelics)
    }
    const ws = await getJson(WORLD_STATE_URL, 'official live data')
    const official = officialVaultTrader(ws)
    const fanVarzia = await getJson('https://api.warframestat.us/pc/vaultTrader', "community copy of Varzia's stock")
    report.varzia.officialMissing = !!ws && !official
    if (official && fanVarzia) Object.assign(report.varzia, compareVaultStock(official, fanVarzia))
    const { buildIndex, extractLists, loadFiles, buildCorrectionsReport, diffMissing } = await import('./corrections-check.mjs')
    const recipes = JSON.parse(await readFile(join(sampleDir, 'ExportRecipes_en.json'), 'utf8')).ExportRecipes || []
    const corr = buildCorrectionsReport(extractLists(await loadFiles(here('../../src-tauri/data/assets/data'))), buildIndex(await readOfficialRecords(sampleDir), recipes))
    const diff = diffMissing(corr.results, state.correctionsMissing || null)
    const all = Object.values(corr.results)
    report.corrections = { newlyMissing: diff.newlyMissing, hiddenMissing: diff.hiddenMissing, checked: all.reduce((n, r) => n + r.total, 0), matchNothing: all.reduce((n, r) => n + r.missing.length, 0) }
    state.correctionsMissing = diff.saved
    const { checkPictures } = await import('./pictures-check.mjs')
    const manifest = JSON.parse(await readFile(join(sampleDir, 'ExportManifest.json'), 'utf8')).Manifest || []
    const pics = checkPictures(await readOfficialRecords(sampleDir), manifest, state.noPicture || null)
    report.pictures = { newlyNoPicture: pics.newlyNoPicture, noPictureTotal: pics.noPicture.length }
    state.noPicture = pics.saved
    if (verdict.ok && arg('--feed-out')) {
      // Only a build the gatekeeper passed is written for publishing.
      const { makeFeed } = await import('./feed.mjs')
      const { readFileSync, existsSync } = await import('node:fs')
      const noticesFile = new URL('./notices.json', import.meta.url)
      const notices = existsSync(noticesFile) ? JSON.parse(readFileSync(noticesFile, 'utf8')) : []
      let communityOnly = []
      if (arg('--export-dir')) {
        const { communityOnlyItems, readExportTables } = await import('./community-only.mjs')
        let dict = {}
        try { dict = JSON.parse(await readFile(join(arg('--export-dir'), 'dict.json'), 'utf8')) } catch { /* names stay as keys */ }
        const officialNames = new Set(bundle.entries.map((e) => String(e.name || '').toLowerCase()).filter(Boolean))
        communityOnly = communityOnlyItems(await readExportTables(arg('--export-dir')), new Set(bundle.entries.map((e) => e.uniqueName)), { officialNames, dict })
      }
      const feed = makeFeed({ total: bundle.counts.byPlace.unsorted || 0, groups: bundle.unsorted, notices, communityOnly }, new Date().toISOString())
      await mkdir(arg('--feed-out'), { recursive: true })
      await writeFile(join(arg('--feed-out'), 'updater-unsorted.json'), feed.fileText)
      await writeFile(join(arg('--feed-out'), 'latest.json'), JSON.stringify(feed.latest) + '\n')
    }
    if (verdict.ok) {
      state.entryIds = bundle.entries.map((e) => e.uniqueName)
      state.unsortedTotal = report.unsorted.total
      state.lastGoodFingerprint = verdict.fingerprint
    }
    }
  }

  const built = buildReport(report)
  await writeFile(out, built.markdown)
  const post = shouldPost(built, state.lastPosted || null)
  // A failed download or a rejected build is not "seen": the next run must try again.
  const failed = report.rejected || report.unreachable.some((u) => u.startsWith('official data files'))
  if (!failed) state.watch = { fingerprint: watch.fingerprint, files: watch.files }
  state.checkedAt = new Date().toISOString()
  if (post) state.lastPosted = built.fingerprint
  await writeFile(statePath, JSON.stringify(state) + '\n')
  console.log(built.markdown)
  console.log(runChecks ? 'Checks ran.' : 'Nothing changed; checks skipped.', post ? 'Report to post.' : 'Nothing new to post.')
  return post ? 0 : 3
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await run(process.argv.slice(2)))
}

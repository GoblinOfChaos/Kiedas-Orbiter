#!/usr/bin/env node
// Watcher: says whether the official data index changed since the last saved
// state, and which files changed, appeared or disappeared. The official drop page
// and the fan drop and items lists (checkers, owner's order 2026-12-16) are
// watched the same way, as extra entries.
//   node scripts/updater/watcher.mjs --state FILE [--save]
// Exit 0 = changed, 3 = unchanged. The state is written only with --save.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchLiveIndexText } from './official-snapshot.mjs'
import { DROP_TABLES_URL } from '../de-drop-tables/fetch.mjs'

export const FAN_DROP_INFO_URL = 'https://drops.warframestat.us/data/info.json'
// The fan items list (items and relics) publishes numbered releases; this address answers with the newest.
export const FAN_ITEMS_LATEST_URL = 'https://github.com/WFCD/warframe-items/releases/latest'
// Stage 4: the rest of the sources the app downloads (updater design v2, source table).
export const EXPORT_PLUS_COMMIT_URL = 'https://api.github.com/repos/calamity-inc/warframe-public-export-plus/commits/HEAD'
export const BROWSE_WF_URLS = ['https://browse.wf/arbys.txt', 'https://browse.wf/sp-incursions.txt', 'https://browse.wf/supplemental-data/glyphs.json']
export const WORLD_STATE_URL = 'https://api.warframe.com/cdn/worldState.php'

// One index line per reachable extra source; an unreachable one is left out.
export function sourceMarkLines({ dropPage, fanInfo, fanItemsRelease, exportPlusCommit, browseWf, varziaStock }) {
  const lines = []
  const hash = (text) => createHash('sha256').update(text).digest('hex')
  if (dropPage) lines.push('official-drop-page!' + createHash('sha256').update(dropPage).digest('hex'))
  if (fanInfo?.hash) lines.push('fan-drop-list!' + fanInfo.hash)
  if (fanItemsRelease) lines.push('fan-items-list!' + fanItemsRelease)
  if (exportPlusCommit) lines.push('export-plus!' + exportPlusCommit)
  if (browseWf) lines.push('browse-wf!' + hash(browseWf))
  if (varziaStock) lines.push('varzia-stock!' + hash(varziaStock))
  return lines.map((line) => line + '\n').join('')
}

// The drop page address answers with a small page that points at the real one.
export async function fetchSourceMarks(fetchImpl = fetch) {
  const text = async (url) => { try { const r = await fetchImpl(url); return r.ok ? await r.text() : null } catch { return null } }
  let dropPage = await text(DROP_TABLES_URL)
  const next = dropPage?.match(/http-equiv=["']?refresh["']?[^>]*url=([^"'>\s]+)/i)?.[1]
  if (next) dropPage = await text(new URL(next, DROP_TABLES_URL).href)
  let fanInfo = null
  try { fanInfo = JSON.parse(await text(FAN_DROP_INFO_URL)) } catch {}
  let fanItemsRelease = null
  try {
    const r = await fetchImpl(FAN_ITEMS_LATEST_URL, { method: 'HEAD', redirect: 'manual' })
    fanItemsRelease = (r.headers.get('location') || '').match(/\/tag\/([^/?#]+)/)?.[1] || null
  } catch {}
  let exportPlusCommit = null
  try { exportPlusCommit = JSON.parse(await text(EXPORT_PLUS_COMMIT_URL))?.sha || null } catch {}
  // All three browse.wf files or none, so one failed download is not read as a change.
  const browseParts = await Promise.all(BROWSE_WF_URLS.map(text))
  const browseWf = browseParts.every((p) => p != null) ? browseParts.join('\n') : null
  let varziaStock = null
  try { varziaStock = JSON.stringify(JSON.parse(await text(WORLD_STATE_URL))?.PrimeVaultTraders?.[0]?.Manifest ?? null) } catch {}
  if (varziaStock === 'null') varziaStock = null
  return { dropPage, fanInfo, fanItemsRelease, exportPlusCommit, browseWf, varziaStock }
}

function indexFiles(indexText) {
  const files = {}
  for (const raw of indexText.split(/\r?\n/)) {
    const line = raw.trim()
    const sep = line.indexOf('!')
    if (sep > 0) files[line.slice(0, sep)] = line.slice(sep + 1)
  }
  return files
}

export function compareIndex(indexText, previous) {
  const files = indexFiles(indexText)
  const lines = Object.entries(files).map(([name, hash]) => `${name}!${hash}`).sort()
  const fingerprint = createHash('sha256').update(lines.join('\n')).digest('hex')
  const before = previous?.files || {}
  const names = Object.keys(files).sort()
  const newFiles = names.filter(n => !(n in before))
  const changedFiles = names.filter(n => n in before && before[n] !== files[n])
  const goneFiles = Object.keys(before).filter(n => !(n in files)).sort()
  return { changed: fingerprint !== previous?.fingerprint, fingerprint, files, changedFiles, newFiles, goneFiles }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const i = args.indexOf('--state')
  const stateFile = i >= 0 ? args[i + 1] : undefined
  if (!stateFile) { console.error('Usage: watcher.mjs --state FILE [--save]'); process.exit(2) }
  let previous = null
  try { previous = JSON.parse(await readFile(stateFile, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
  const result = compareIndex(await fetchLiveIndexText() + '\n' + sourceMarkLines(await fetchSourceMarks()), previous)
  console.log(result.changed ? 'Official data changed' : 'Official data unchanged')
  for (const [label, list] of [['changed', result.changedFiles], ['new', result.newFiles], ['gone', result.goneFiles]]) {
    for (const name of list) console.log(`  ${label}: ${name}`)
  }
  if (args.includes('--save')) {
    await writeFile(stateFile, JSON.stringify({ checkedAt: new Date().toISOString(), fingerprint: result.fingerprint, files: result.files }, null, 1) + '\n')
  }
  process.exit(result.changed ? 0 : 3)
}

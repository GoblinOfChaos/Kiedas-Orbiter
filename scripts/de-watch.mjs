#!/usr/bin/env node
// Watcher for DE's official game data (PublicExport).
//
// Downloads DE's tiny index file, compares each data file's hash with the last
// snapshot, downloads only the files that changed, and reports new, missing and
// shrunken items in plain English. The first run is a baseline: it builds the
// snapshot and stays silent.
//
// Usage:
//   node scripts/de-watch.mjs [--dry] [--state-dir PATH]
// Exit codes: 0 the check worked (including "nothing changed"), 2 could not
// fetch.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const INDEX_URL = 'https://origin.warframe.com/PublicExport/index_en.txt.lzma'
const MANIFEST_BASE = 'https://content.warframe.com/PublicExport/Manifest/'
const USER_AGENT = 'wiki-data-watch/1.0'
const FETCH_TIMEOUT_MS = 30000
const FETCH_TRIES = 3
const FETCH_RETRY_MS = 1000
const DOWNLOAD_PAUSE_MS = 1000
const MAX_ITEM_LINES = 200

// --- index and item extraction -------------------------------------------

// The index is one line per data file, like
// `ExportWarframes_en.json!00_AIDVHigS64IrZQVY2GdWfg`.
export function parseIndex(text) {
  const files = {}
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const cut = line.indexOf('!')
    if (cut < 0) continue
    const fileName = line.slice(0, cut)
    const hash = line.slice(cut + 1)
    if (!fileName || !hash) continue
    files[fileName] = { hash, entry: line }
  }
  return { files }
}

// Clean raw control characters (0x00-0x1F) before JSON.parse so one stray
// tab or line break inside a DE string does not break the whole check.
export function parseCleanJson(text) {
  const cleaned = String(text ?? '').replace(/[\x00-\x1f]/g, '')
  return JSON.parse(cleaned)
}

// From one parsed data file, take only the lists (arrays) whose objects have a
// string `uniqueName`. Everything else (dictionaries, texture lists, ...) is
// skipped.
export function extractItems(json) {
  const out = {}
  if (!json || typeof json !== 'object') return out
  for (const listName of Object.keys(json)) {
    const list = json[listName]
    if (!Array.isArray(list)) continue
    const items = {}
    for (const obj of list) {
      if (!obj || typeof obj !== 'object' || typeof obj.uniqueName !== 'string' || !obj.uniqueName) continue
      const uniqueName = obj.uniqueName
      const name = typeof obj.name === 'string' && obj.name ? obj.name : uniqueName
      const hidden = obj.excludeFromCodex === true || obj.codexSecret === true
      items[uniqueName] = { name, hidden }
    }
    if (Object.keys(items).length > 0) out[listName] = items
  }
  return out
}

function listKey(fileName, listName) {
  return `${fileName}::${listName}`
}

function sortedByListThenName(rows) {
  return rows.slice().sort((a, b) =>
    a.list < b.list ? -1 : a.list > b.list ? 1 : a.uniqueName < b.uniqueName ? -1 : a.uniqueName > b.uniqueName ? 1 : 0)
}

function sortedFileNames(names) {
  return names.slice().sort()
}

// A list "shrunk" when it lost at least 3 items AND at least 5% of its items.
export function compareSnapshots(oldSnap, newSnap) {
  const diff = {
    addedItems: [],
    removedItems: [],
    shrunkLists: [],
    changedFiles: [],
    newFiles: [],
    lostFiles: []
  }
  if (!oldSnap) return diff

  const oldFiles = (oldSnap && oldSnap.files) || {}
  const newFiles = (newSnap && newSnap.files) || {}
  for (const fileName of Object.keys(newFiles)) {
    if (!(fileName in oldFiles)) diff.newFiles.push(fileName)
    else if (oldFiles[fileName] !== newFiles[fileName]) diff.changedFiles.push(fileName)
  }
  for (const fileName of Object.keys(oldFiles)) {
    if (!(fileName in newFiles)) diff.lostFiles.push(fileName)
  }
  diff.changedFiles = sortedFileNames(diff.changedFiles)
  diff.newFiles = sortedFileNames(diff.newFiles)
  diff.lostFiles = sortedFileNames(diff.lostFiles)

  const oldItems = (oldSnap && oldSnap.items) || {}
  const newItems = (newSnap && newSnap.items) || {}

  for (const key of Object.keys(newItems)) {
    const afterList = newItems[key]
    const beforeList = oldItems[key]
    for (const uniqueName of Object.keys(afterList)) {
      const item = afterList[uniqueName]
      if (!beforeList || !(uniqueName in beforeList)) {
        diff.addedItems.push({ list: key, uniqueName, name: item.name, hidden: item.hidden === true })
      }
    }
    if (beforeList) {
      const before = Object.keys(beforeList).length
      const after = Object.keys(afterList).length
      if (before - after >= 3 && before > 0 && (before - after) / before >= 0.05) {
        diff.shrunkLists.push({ list: key, before, after })
      }
    }
  }
  for (const key of Object.keys(oldItems)) {
    const beforeList = oldItems[key]
    const afterList = newItems[key]
    if (!afterList) {
      for (const uniqueName of Object.keys(beforeList)) {
        const item = beforeList[uniqueName]
        diff.removedItems.push({ list: key, uniqueName, name: item.name })
      }
      continue
    }
    for (const uniqueName of Object.keys(beforeList)) {
      if (!(uniqueName in afterList)) {
        const item = beforeList[uniqueName]
        diff.removedItems.push({ list: key, uniqueName, name: item.name })
      }
    }
  }

  diff.addedItems = sortedByListThenName(diff.addedItems)
  diff.removedItems = sortedByListThenName(diff.removedItems)
  diff.shrunkLists.sort((a, b) => (a.list < b.list ? -1 : a.list > b.list ? 1 : 0))
  return diff
}

// --- plain English report --------------------------------------------------

// "ExportWarframes_en.json::ExportWarframes" -> "Warframes" (plain words for the report)
function plainListName(list) {
  const last = String(list).split('::').pop()
  return last.replace(/^Export/, '') || String(list)
}
function plural(n, one, many) { return `${n} ${n === 1 ? one : many}` }

export function plainReport(diff, whenText, failedFiles = []) {
  const empty = !diff || (
    diff.addedItems.length === 0 &&
    diff.removedItems.length === 0 &&
    diff.shrunkLists.length === 0 &&
    diff.changedFiles.length === 0 &&
    diff.newFiles.length === 0 &&
    diff.lostFiles.length === 0
  )
  const failed = Array.isArray(failedFiles) ? failedFiles : []
  if (empty && failed.length === 0) {
    return whenText ? `${whenText}\nNothing changed in the game data.` : 'Nothing changed in the game data.'
  }
  const lines = []
  if (empty) {
    if (whenText) lines.push(whenText)
  } else {
    const summary = `${plural(diff.addedItems.length, 'new item', 'new items')}, ${plural(diff.removedItems.length, 'missing item', 'missing items')}, ${plural(diff.shrunkLists.length, 'shrunken list', 'shrunken lists')}`
    lines.push(whenText ? `${whenText}\n${summary}` : summary)

    let shown = 0
    let leftOut = 0
    const itemLines = []
    for (const item of diff.addedItems) {
      if (shown >= MAX_ITEM_LINES) { leftOut++; continue }
      itemLines.push(`New item: ${item.name} (in ${plainListName(item.list)})${item.hidden ? ", hidden in the game's codex" : ''}`)
      shown++
    }
    for (const item of diff.removedItems) {
      if (shown >= MAX_ITEM_LINES) { leftOut++; continue }
      itemLines.push(`Missing item: ${item.name} (was in ${plainListName(item.list)})`)
      shown++
    }
    lines.push(...itemLines)
    if (leftOut > 0) lines.push(`... and ${leftOut} more items left out.`)
    for (const shrunk of diff.shrunkLists) {
      lines.push(`List shrank: ${plainListName(shrunk.list)} went from ${shrunk.before} to ${shrunk.after} items.`)
    }
  }
  for (const f of failed) {
    lines.push(`Could not read game data file ${f.fileName}: ${f.error}`)
  }
  return lines.join('\n')
}

// --- runWatch --------------------------------------------------------------

function whenText(now) {
  const d = now ? new Date(now) : new Date()
  const pad = v => String(v).padStart(2, '0')
  return `Checked ${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

function stamp(date) {
  const pad = v => String(v).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
}

export async function runWatch({ stateDir, fetchText, fetchJson, dry = false, now = null }) {
  const when = whenText(now)
  const stampDate = now ? new Date(now) : new Date()

  let indexText
  try {
    indexText = await fetchText(INDEX_URL)
  } catch (err) {
    throw new Error(`Could not download the game data index file from the official site: ${err && err.message ? err.message : err}`)
  }
  const index = parseIndex(indexText)

  const snapPath = path.join(stateDir, 'snapshot.json')
  let oldSnap = null
  // A dry run reads the saved snapshot to compare against it, but never writes.
  try {
    oldSnap = JSON.parse(await fsp.readFile(snapPath, 'utf8'))
  } catch {
    oldSnap = null
  }
  const baseline = !oldSnap

  const oldFiles = (oldSnap && oldSnap.files) || {}
  const oldItems = (oldSnap && oldSnap.items) || {}
  const newFiles = {}
  const newItems = {}
  const downloaded = []
  const failedFiles = []
  let firstDownload = true
  for (const fileName of Object.keys(index.files)) {
    const { hash, entry } = index.files[fileName]
    if (!baseline && oldFiles[fileName] === hash) {
      newFiles[fileName] = hash
      // Unchanged file: keep its items from the old snapshot, no download.
      for (const key of Object.keys(oldItems)) {
        if (key.startsWith(`${fileName}::`)) newItems[key] = oldItems[key]
      }
      continue
    }
    if (!firstDownload && !dry) {
      await sleep(DOWNLOAD_PAUSE_MS)
    }
    firstDownload = false
    let json
    try {
      const raw = await fetchJson(MANIFEST_BASE + entry)
      json = typeof raw === 'string' ? parseCleanJson(raw) : raw
    } catch (err) {
      const msg = err && err.message ? err.message : String(err)
      failedFiles.push({ fileName, error: msg })
      if (!baseline && (fileName in oldFiles)) {
        newFiles[fileName] = oldFiles[fileName]
        for (const key of Object.keys(oldItems)) {
          if (key.startsWith(`${fileName}::`)) newItems[key] = oldItems[key]
        }
      }
      continue
    }
    newFiles[fileName] = hash
    const extracted = extractItems(json)
    for (const listName of Object.keys(extracted)) {
      newItems[listKey(fileName, listName)] = extracted[listName]
    }
    downloaded.push(fileName)
  }

  if (downloaded.length === 0 && failedFiles.length > 0) {
    throw new Error(`Could not download the game data file ${failedFiles[0].fileName} from the official site: ${failedFiles[0].error}`)
  }

  const newSnap = { files: newFiles, items: newItems }
  const diff = compareSnapshots(baseline ? null : oldSnap, newSnap)
  const report = plainReport(diff, when, failedFiles)

  if (!dry) {
    await fsp.mkdir(path.join(stateDir, 'reports'), { recursive: true })
    // Everything succeeded from here on, so it is safe to write.
    await fsp.writeFile(snapPath, JSON.stringify(newSnap, null, 2) + '\n', 'utf8')
    await fsp.writeFile(
      path.join(stateDir, 'reports', `de-${stamp(stampDate)}.txt`),
      report + '\n',
      'utf8')
    await fsp.writeFile(
      path.join(stateDir, 'latest.json'),
      JSON.stringify({ ...diff, failedFiles, checkedAt: new Date(stampDate).toISOString() }, null, 2) + '\n',
      'utf8')
  }

  return { diff, report, downloaded, failedFiles, baseline }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// --- real fetchers (only used from the command line) -----------------------

function fetchWithRetry(url) {
  const attempt = tryNumber => fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  }).then(async res => {
    if (!res.ok) throw new Error(`the site answered with status ${res.status}`)
    return res
  }).catch(err => {
    if (tryNumber >= FETCH_TRIES) {
      throw new Error(`after ${FETCH_TRIES} tries: ${err && err.message ? err.message : err}`)
    }
    return sleep(FETCH_RETRY_MS).then(() => attempt(tryNumber + 1))
  })
  return attempt(1)
}

// The index is LZMA compressed; `xz --format=lzma -dc` turns it into plain text.
function decompressWithXz(bytes) {
  return new Promise((resolve, reject) => {
    const child = spawn('xz', ['--format=lzma', '-dc'], { stdio: ['pipe', 'pipe', 'pipe'] })
    const chunks = []
    let stderr = ''
    child.stdout.on('data', chunk => chunks.push(chunk))
    child.stderr.on('data', chunk => { stderr += String(chunk) })
    child.on('error', err => reject(new Error(`could not start the xz program: ${err.message}`)))
    child.on('close', code => {
      if (code === 0) resolve(Buffer.concat(chunks).toString('utf8'))
      else reject(new Error(`the xz program failed: ${stderr.trim() || 'exit code ' + code}`))
    })
    child.stdin.on('error', () => { /* the child may exit early; the close handler reports it */ })
    child.stdin.end(bytes)
  })
}

async function realFetchText(url) {
  const res = await fetchWithRetry(url)
  const bytes = Buffer.from(await res.arrayBuffer())
  return decompressWithXz(bytes)
}

async function realFetchJson(url) {
  const res = await fetchWithRetry(url)
  return parseCleanJson(await res.text())
}

// --- command line ----------------------------------------------------------

function defaultStateDir() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const appDir = path.resolve(scriptDir, '..')
  const root = path.resolve(appDir, '..', '..')
  return path.join(root, 'wiki_xml_export', 'update-home', 'de-watch')
}

async function main(argv) {
  let dry = false
  let stateDir = defaultStateDir()
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry') dry = true
    else if (argv[i] === '--state-dir') {
      i++
      if (i >= argv.length) {
        console.error('--state-dir needs a path.')
        return 2
      }
      stateDir = path.resolve(argv[i])
    } else {
      console.error(`Unknown option: ${argv[i]}`)
      return 2
    }
  }

  try {
    const { report } = await runWatch({ stateDir, fetchText: realFetchText, fetchJson: realFetchJson, dry })
    console.log(report)
    return 0
  } catch (err) {
    console.error(String(err && err.message ? err.message : err))
    return 2
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  main(process.argv.slice(2)).then(code => {
    process.exitCode = code
  })
}

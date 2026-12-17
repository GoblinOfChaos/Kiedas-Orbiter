#!/usr/bin/env node
// Wiki updater: "stage, settle, prove, apply, audit".
//
// Usage:
//   node scripts/wiki-update.mjs [--dry] [--log-file PATH]
// Env:
//   WIKI_ROOT  root folder that holds wiki_store, wiki_xml_export, ...
//              (default: two folders above the app folder)

import { spawn } from 'node:child_process'
import fs, { createReadStream } from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { mergeVendors } from './build-wiki-vendors-acquisition.mjs'
import { appendNeedsReread, findUnsupportedQuotes, isParkedQuote, loadParkedQuoteSet, needsRereadPath } from './lib/needs-reread.mjs'
import { checkGhAuthStatus, writeStatusFile } from './lib/wiki-status.mjs'
import { buildGapList } from './lib/gap-list.mjs'
import { runFetchWithRetry } from './lib/wiki-fetch-retry.mjs'

const CHECK_TIMEOUT_MS = 180000
const FETCH_TIMEOUT_MS = 600000
const BUILD_TIMEOUT_MS = 600000
const ITEM_ROUTE_TIMEOUT_MS = 600000
const MAX_TITLES_IN_LOG = 200
const MAX_ITEM_ROUTE_DIFF_LINES = 40
const DEFAULT_MIN_KEEP_RATIO = 0.98
const DEFAULT_MAX_SHRUNK_PAGES = 50
const DEFAULT_MAX_SHRUNK_RATIO = 0.01
const DEFAULT_MAX_SHRUNK_TEXT_LOSS_RATIO = 0.60
const DEFAULT_MAX_EMPTIED_PAGES = 5
// More new stale quotes than this in one run points at a broken download, not normal wiki edits: refuse instead of parking.
const MAX_NEW_PARKED_QUOTES = 25
const MIN_FREE_DISK_BYTES = 5 * 1024 * 1024 * 1024
const QUOTE_PROOF_CHECKS = new Set([
  'tests/data/verifiedRoutes.resources.test.mjs',
  'tests/data/verifiedRoutes.cosmetics.test.mjs',
  'tests/data/verifiedRoutes.other.test.mjs',
])
const SNAPSHOT_SKIP_DIRS = new Set(['node_modules', 'target', 'target-box', 'dist', '.git'])
const ITEM_ROUTE_CATEGORY_FILES = [
  'src-tauri/data/assets/data/verified-routes.resources.json',
  'src-tauri/data/assets/data/verified-routes.cosmetics.json',
  'src-tauri/data/assets/data/verified-routes.other.json',
  'src-tauri/data/assets/data/verified-routes.hand-added.json',
]
const ITEM_ROUTE_MERGED_FILE = 'src-tauri/data/assets/data/verified-routes.json'
const ITEM_ROUTE_BLUEPRINTS_FILE = 'src-tauri/data/assets/data/wiki-blueprints-acquisition.json'
const ITEM_ROUTE_RESEARCH_FILE = 'src-tauri/data/assets/data/wiki-research-acquisition.json'
const ITEM_ROUTE_SIGILS_FILE = 'src-tauri/data/assets/data/wiki-sigils-acquisition.json'
const GAP_LIST_TIMEOUT_MS = 8 * 60 * 1000
const ITEM_ROUTE_RESOURCE_SOURCES_FILE = 'src-tauri/data/assets/data/wiki-resource-sources.json'
const ITEM_ROUTE_BASELINE_FILE = 'tests/t38-comparison.json'
const ITEM_ROUTE_OUTPUT_FILES = [
  ITEM_ROUTE_BASELINE_FILE,
  ...ITEM_ROUTE_CATEGORY_FILES,
  ITEM_ROUTE_MERGED_FILE,
  ITEM_ROUTE_BLUEPRINTS_FILE,
  ITEM_ROUTE_RESEARCH_FILE,
  ITEM_ROUTE_SIGILS_FILE,
  ITEM_ROUTE_RESOURCE_SOURCES_FILE,
]

function pad(value) {
  return String(value).padStart(2, '0')
}

function logStamp(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`
}

function localDateStamp(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

async function moveDir(src, dest) {
  try {
    await fsp.rename(src, dest)
  } catch {
    await copyDirExact(src, dest)
    await fsp.rm(src, { recursive: true, force: true })
  }
}

async function archivePreviousBackup(backupFolders, backupHistoryDir, say) {
  const existing = backupFolders.filter(([, dirPath]) => fs.existsSync(dirPath))
  if (existing.length === 0) return
  try {
    const stat = await fsp.stat(existing[0][1])
    const dateFolder = localDateStamp(stat.mtime)
    const historyTargetDir = path.join(backupHistoryDir, dateFolder)
    await fsp.rm(historyTargetDir, { recursive: true, force: true })
    await fsp.mkdir(historyTargetDir, { recursive: true })
    for (const [name, srcPath] of existing) {
      await moveDir(srcPath, path.join(historyTargetDir, name))
    }
    say(`Kept the previous backup in the 7-day history as ${dateFolder}.`)

    const entries = await fsp.readdir(backupHistoryDir, { withFileTypes: true })
    const dateDirs = entries
      .filter(entry => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name))
      .map(entry => entry.name)
      .sort((a, b) => b.localeCompare(a))
    const toRemove = dateDirs.slice(7)
    for (const name of toRemove) {
      await fsp.rm(path.join(backupHistoryDir, name), { recursive: true, force: true })
    }
    if (toRemove.length > 0) {
      say(`Removed ${toRemove.length} backup(s) older than 7 days.`)
    }
  } catch (error) {
    say(`Could not keep the older backup copy: ${error.message}`)
  }
}

function tail(text, lines = 20) {
  return String(text || '').split(/\r?\n/).filter(line => line.trim()).slice(-lines).join('\n')
}

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

async function sha256File(file) {
  const buf = await fsp.readFile(file)
  return { size: buf.length, sha256: sha256Buffer(buf), buf }
}

function runCommand(command, extraArgs = [], timeoutMs = 0) {
  return new Promise(resolve => {
    let child = null
    let timedOut = false
    let output = ''
    let timer = null
    let settled = false
    const finish = result => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(result)
    }
    const start = useNice => {
      const cmd = useNice ? 'nice' : command.cmd
      const args = useNice
        ? ['-n', '19', command.cmd, ...(command.args || []), ...extraArgs]
        : [...(command.args || []), ...extraArgs]
      child = spawn(cmd, args, { cwd: command.cwd, env: { ...process.env, ...(command.env || {}) } })
      const take = chunk => {
        output += chunk.toString()
        if (output.length > 200000) output = output.slice(-100000)
      }
      child.stdout?.on('data', take)
      child.stderr?.on('data', take)
      child.on('error', error => {
        if (useNice && error.code === 'ENOENT') { start(false); return }
        finish({ ok: false, code: null, output, timedOut, error })
      })
      child.on('close', code => finish({ ok: !timedOut && code === 0, code, output, timedOut }))
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true
        try { child.kill('SIGKILL') } catch { /* already gone */ }
      }, timeoutMs)
    }
    start(true)
  })
}

async function readPageHashes(file) {
  const map = new Map()
  if (!fs.existsSync(file)) return map
  const reader = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })
  for await (const line of reader) {
    if (!line.trim()) continue
    let page
    try { page = JSON.parse(line) } catch { continue }
    if (!page || typeof page.title !== 'string') continue
    map.set(page.title, sha256Buffer(Buffer.from(String(page.wikitext ?? ''), 'utf8')))
  }
  return map
}

async function readPageLengths(file) {
  const map = new Map()
  if (!fs.existsSync(file)) return map
  const reader = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })
  for await (const line of reader) {
    if (!line.trim()) continue
    let page
    try { page = JSON.parse(line) } catch { continue }
    if (!page || typeof page.title !== 'string') continue
    map.set(page.title, String(page.wikitext ?? '').trim().length)
  }
  return map
}

export async function checkPageContentGuard(oldFile, newFile, options = {}) {
  const maxShrunkPages = options.maxShrunkPages ?? DEFAULT_MAX_SHRUNK_PAGES
  const maxShrunkRatio = options.maxShrunkRatio ?? DEFAULT_MAX_SHRUNK_RATIO
  const maxShrunkTextLossRatio = options.maxShrunkTextLossRatio ?? DEFAULT_MAX_SHRUNK_TEXT_LOSS_RATIO
  const maxEmptiedPages = options.maxEmptiedPages ?? DEFAULT_MAX_EMPTIED_PAGES

  const [oldLens, newLens] = await Promise.all([readPageLengths(oldFile), readPageLengths(newFile)])
  let commonCount = 0
  const shrunkPages = []
  const emptiedPages = []
  for (const [title, oldLen] of oldLens) {
    if (!newLens.has(title)) continue
    commonCount += 1
    const newLen = newLens.get(title)
    if (oldLen > 0 && newLen === 0) {
      emptiedPages.push(title)
    }
    if (oldLen > 0 && (oldLen - newLen) / oldLen > maxShrunkTextLossRatio) {
      shrunkPages.push(title)
    }
  }
  shrunkPages.sort()
  emptiedPages.sort()

  const shrunkRatio = commonCount > 0 ? shrunkPages.length / commonCount : 0
  const tooManyEmptied = emptiedPages.length > maxEmptiedPages
  const tooManyShrunk = shrunkPages.length > maxShrunkPages || shrunkRatio > maxShrunkRatio
  if (!tooManyEmptied && !tooManyShrunk) {
    return { ok: true, commonCount, shrunkPages, emptiedPages, reason: '' }
  }
  const parts = []
  if (tooManyEmptied) {
    parts.push(`${emptiedPages.length} pages that had text became empty (limit ${maxEmptiedPages}). Examples: ${emptiedPages.slice(0, 10).join(', ')}`)
  }
  if (tooManyShrunk) {
    const pct = (shrunkRatio * 100).toFixed(1)
    parts.push(`${shrunkPages.length} of ${commonCount} pages (${pct}%) lost over ${Math.round(maxShrunkTextLossRatio * 100)}% of their text (limit ${maxShrunkRatio * 100}% or ${maxShrunkPages} pages). Examples: ${shrunkPages.slice(0, 10).join(', ')}`)
  }
  return {
    ok: false,
    commonCount,
    shrunkPages,
    emptiedPages,
    reason: `Refused: ${parts.join('; ')}.`,
  }
}

export async function compareStores(oldFile, newFile) {
  const [oldMap, newMap] = await Promise.all([readPageHashes(oldFile), readPageHashes(newFile)])
  const changed = []
  const added = []
  const lost = []
  for (const [title, hash] of oldMap) {
    if (!newMap.has(title)) lost.push(title)
    else if (newMap.get(title) !== hash) changed.push(title)
  }
  for (const title of newMap.keys()) if (!oldMap.has(title)) added.push(title)
  changed.sort()
  added.sort()
  lost.sort()
  return {
    changed,
    added,
    lost,
    counts: { oldPages: oldMap.size, newPages: newMap.size, changed: changed.length, added: added.length, lost: lost.length },
  }
}

async function snapshotDirFiles(dir, { skipDirs = new Set() } = {}) {
  const map = new Map()
  if (!fs.existsSync(dir)) return map
  async function walk(current) {
    const entries = await fsp.readdir(current, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue
        await walk(path.join(current, entry.name))
      } else if (entry.isFile()) {
        const full = path.join(current, entry.name)
        const rel = path.relative(dir, full).split(path.sep).join('/')
        const { size, sha256 } = await sha256File(full)
        map.set(rel, { size, sha256 })
      }
    }
  }
  await walk(dir)
  return map
}

function compareFileMaps(before, after, allowedRelPaths = new Set()) {
  const unexpected = []
  for (const [rel, info] of before) {
    if (allowedRelPaths.has(rel)) continue
    const afterInfo = after.get(rel)
    if (!afterInfo) unexpected.push({ path: rel, kind: 'deleted' })
    else if (afterInfo.size !== info.size || afterInfo.sha256 !== info.sha256) unexpected.push({ path: rel, kind: 'modified' })
  }
  for (const rel of after.keys()) {
    if (allowedRelPaths.has(rel)) continue
    if (!before.has(rel)) unexpected.push({ path: rel, kind: 'added' })
  }
  return unexpected
}

async function copyDirExact(src, dest) {
  await fsp.mkdir(dest, { recursive: true })
  const entries = await fsp.readdir(src, { withFileTypes: true })
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name)
    const destPath = path.join(dest, entry.name)
    if (entry.isDirectory()) await copyDirExact(srcPath, destPath)
    // COPYFILE_FICLONE: instant, no extra disk space on this drive (copy-on-write); falls back to a normal copy elsewhere.
    else if (entry.isFile()) await fsp.copyFile(srcPath, destPath, fs.constants.COPYFILE_FICLONE)
  }
}

async function restoreScratchDir(liveDir, backupDir, relPrefix) {
  const touched = []
  const backupExists = fs.existsSync(backupDir)
  const liveExists = fs.existsSync(liveDir)

  if (!backupExists) {
    if (liveExists) {
      const files = await snapshotDirFiles(liveDir)
      for (const rel of files.keys()) touched.push(`${relPrefix}/${rel}`)
      await fsp.rm(liveDir, { recursive: true, force: true })
    }
    return touched
  }

  const backupFiles = await snapshotDirFiles(backupDir)
  const liveFiles = await snapshotDirFiles(liveDir)

  for (const rel of liveFiles.keys()) {
    if (!backupFiles.has(rel)) {
      await fsp.rm(path.join(liveDir, rel), { force: true })
      touched.push(`${relPrefix}/${rel}`)
    }
  }
  for (const [rel, info] of backupFiles) {
    const liveInfo = liveFiles.get(rel)
    if (!liveInfo || liveInfo.size !== info.size || liveInfo.sha256 !== info.sha256) {
      const destFile = path.join(liveDir, rel)
      await fsp.mkdir(path.dirname(destFile), { recursive: true })
      await fsp.copyFile(path.join(backupDir, rel), destFile)
      touched.push(`${relPrefix}/${rel}`)
    }
  }
  return touched
}

async function restoreScratchFile(liveFile, backupFile, relPath) {
  const backupExists = fs.existsSync(backupFile)
  const liveExists = fs.existsSync(liveFile)
  if (!backupExists) {
    if (liveExists) {
      await fsp.rm(liveFile, { force: true })
      return [relPath]
    }
    return []
  }
  const backupInfo = await sha256File(backupFile)
  const liveInfo = liveExists ? await sha256File(liveFile) : null
  if (!liveInfo || liveInfo.size !== backupInfo.size || liveInfo.sha256 !== backupInfo.sha256) {
    await fsp.mkdir(path.dirname(liveFile), { recursive: true })
    await fsp.copyFile(backupFile, liveFile)
    return [relPath]
  }
  return []
}

async function diffEvidenceDirs(beforeDir, afterDir) {
  const diffs = []
  const beforeFiles = await snapshotDirFiles(beforeDir)
  const afterFiles = await snapshotDirFiles(afterDir)
  const allNames = new Set([...beforeFiles.keys(), ...afterFiles.keys()])
  for (const rel of [...allNames].sort()) {
    const bInfo = beforeFiles.get(rel)
    const aInfo = afterFiles.get(rel)
    if (bInfo && aInfo && bInfo.size === aInfo.size && bInfo.sha256 === aInfo.sha256) continue
    const oldLines = bInfo ? (await fsp.readFile(path.join(beforeDir, rel), 'utf8')).split(/\r?\n/) : []
    const newLines = aInfo ? (await fsp.readFile(path.join(afterDir, rel), 'utf8')).split(/\r?\n/) : []
    const oldSet = new Set(oldLines)
    const newSet = new Set(newLines)
    const removed = oldLines.filter(l => !newSet.has(l)).slice(0, 20)
    const added = newLines.filter(l => !oldSet.has(l)).slice(0, 20)
    diffs.push({ file: rel, removed, added })
  }
  return diffs
}

function canonicalizeJson(value, isRoot = true) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const items = value.map(item => canonicalizeJson(item, false))
    const withKey = items.map(item => ({ item, key: JSON.stringify(item) }))
    withKey.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    return withKey.map(entry => entry.item)
  }
  const out = {}
  const keys = Object.keys(value).sort()
  for (const key of keys) {
    if (isRoot && key === '_attribution' && value[key] && typeof value[key] === 'object' && !Array.isArray(value[key])) {
      const attr = { ...value[key] }
      delete attr.converted_at
      out[key] = canonicalizeJson(attr, false)
    } else {
      out[key] = canonicalizeJson(value[key], false)
    }
  }
  return out
}

function moduleJsonEqual(bufA, bufB) {
  if (Buffer.compare(bufA, bufB) === 0) return { equal: true, noisy: false }
  try {
    const a = canonicalizeJson(JSON.parse(bufA.toString('utf8')), true)
    const b = canonicalizeJson(JSON.parse(bufB.toString('utf8')), true)
    return { equal: JSON.stringify(a) === JSON.stringify(b), noisy: true }
  } catch {
    return { equal: false, noisy: false }
  }
}

function gunzipIfPossible(buf) {
  try {
    return gunzipSync(buf)
  } catch {
    return buf
  }
}

async function settleModuleJson(liveDir, rawDir, stagedDir) {
  await fsp.rm(stagedDir, { recursive: true, force: true })
  if (fs.existsSync(liveDir)) await copyDirExact(liveDir, stagedDir)
  else await fsp.mkdir(stagedDir, { recursive: true })

  const rawFiles = await snapshotDirFiles(rawDir)
  const liveFiles = await snapshotDirFiles(liveDir)
  const stats = { keptIdentical: [], keptNoisy: [], replaced: [], added: [], noLongerProduced: [] }

  for (const rel of rawFiles.keys()) {
    const rawPath = path.join(rawDir, rel)
    const stagedPath = path.join(stagedDir, rel)
    if (!liveFiles.has(rel)) {
      await fsp.mkdir(path.dirname(stagedPath), { recursive: true })
      await fsp.copyFile(rawPath, stagedPath)
      stats.added.push(rel)
      continue
    }
    const rawBuf = await fsp.readFile(rawPath)
    const liveBuf = await fsp.readFile(path.join(liveDir, rel))
    const cmp = moduleJsonEqual(liveBuf, rawBuf)
    if (cmp.equal) {
      if (cmp.noisy) stats.keptNoisy.push(rel)
      else stats.keptIdentical.push(rel)
    } else {
      await fsp.mkdir(path.dirname(stagedPath), { recursive: true })
      await fsp.writeFile(stagedPath, rawBuf)
      stats.replaced.push(rel)
    }
  }

  for (const rel of liveFiles.keys()) {
    if (!rawFiles.has(rel)) stats.noLongerProduced.push(rel)
  }
  return stats
}

async function settleBundledStore(liveDir, rawDir, stagedDir) {
  await fsp.rm(stagedDir, { recursive: true, force: true })
  if (fs.existsSync(liveDir)) await copyDirExact(liveDir, stagedDir)
  else await fsp.mkdir(stagedDir, { recursive: true })

  const liveModulesDir = path.join(liveDir, 'modules')
  const rawModulesDir = path.join(rawDir, 'modules')
  const stagedModulesDir = path.join(stagedDir, 'modules')
  await fsp.mkdir(stagedModulesDir, { recursive: true })

  const liveModules = await snapshotDirFiles(liveModulesDir)
  const rawModules = await snapshotDirFiles(rawModulesDir)
  const stats = { keptIdentical: [], keptNoisy: [], replaced: [], added: [], removed: [], indexChanged: false }

  for (const rel of rawModules.keys()) {
    const rawPath = path.join(rawModulesDir, rel)
    const stagedPath = path.join(stagedModulesDir, rel)
    if (!liveModules.has(rel)) {
      await fsp.mkdir(path.dirname(stagedPath), { recursive: true })
      await fsp.copyFile(rawPath, stagedPath)
      stats.added.push(rel)
      continue
    }
    const rawBuf = await fsp.readFile(rawPath)
    const liveBuf = await fsp.readFile(path.join(liveModulesDir, rel))
    if (Buffer.compare(rawBuf, liveBuf) === 0) {
      stats.keptIdentical.push(rel)
      continue
    }
    const rawUnpacked = gunzipIfPossible(rawBuf)
    const liveUnpacked = gunzipIfPossible(liveBuf)
    if (Buffer.compare(rawUnpacked, liveUnpacked) === 0) {
      stats.keptNoisy.push(rel)
    } else {
      await fsp.mkdir(path.dirname(stagedPath), { recursive: true })
      await fsp.writeFile(stagedPath, rawBuf)
      stats.replaced.push(rel)
    }
  }

  for (const rel of liveModules.keys()) {
    if (!rawModules.has(rel)) {
      await fsp.rm(path.join(stagedModulesDir, rel), { force: true })
      stats.removed.push(rel)
    }
  }

  const anyModuleChange = stats.replaced.length > 0 || stats.added.length > 0 || stats.removed.length > 0
  const liveIndexPath = path.join(liveDir, 'index.json')
  const rawIndexPath = path.join(rawDir, 'index.json')
  const stagedIndexPath = path.join(stagedDir, 'index.json')

  if (fs.existsSync(rawIndexPath)) {
    if (!anyModuleChange && fs.existsSync(liveIndexPath)) {
      // Keep live index.json byte for byte.
    } else {
      const rawIndex = JSON.parse(await fsp.readFile(rawIndexPath, 'utf8'))
      const liveIndex = fs.existsSync(liveIndexPath) ? JSON.parse(await fsp.readFile(liveIndexPath, 'utf8')) : null
      const liveByFile = new Map((liveIndex?.modules || []).map(m => [m.file, m]))
      const keptSet = new Set([...stats.keptIdentical, ...stats.keptNoisy])
      if (Array.isArray(rawIndex.modules)) {
        rawIndex.modules = rawIndex.modules.map(entry => {
          if (keptSet.has(entry.file) && liveByFile.has(entry.file)) return liveByFile.get(entry.file)
          return entry
        })
      }
      await fsp.writeFile(stagedIndexPath, `${JSON.stringify(rawIndex, null, 2)}\n`, 'utf8')
      stats.indexChanged = true
    }
  }

  // Verify every entry in staged index.json matches the real file size and sha256.
  if (fs.existsSync(stagedIndexPath)) {
    const stagedIndex = JSON.parse(await fsp.readFile(stagedIndexPath, 'utf8'))
    for (const entry of stagedIndex.modules || []) {
      const modPath = path.join(stagedModulesDir, entry.file)
      if (!fs.existsSync(modPath)) {
        throw new Error(`Bundled wiki index verification failed: missing file modules/${entry.file}`)
      }
      const actual = await sha256File(modPath)
      if (actual.size !== entry.bytes || actual.sha256 !== entry.sha256) {
        throw new Error(`Bundled wiki index verification failed for modules/${entry.file} (size or sha256 mismatch)`)
      }
    }
  }

  return stats
}

function defaultFetchCommand(root) {
  return {
    name: 'fetch new or changed wiki pages',
    cmd: 'python3',
    args: ['-I', 'update_current.py'],
    cwd: path.join(root, 'wiki_xml_export'),
  }
}

function defaultBuildCommands(root, appDir, workDir) {
  return [
    {
      name: 'rebuild the saved wiki (pages.jsonl and redirects)',
      cmd: 'node',
      args: ['scripts/wiki-xml-to-store.mjs',
        '--xml-dir', path.join(root, 'wiki_xml_export', 'current'),
        '--out-dir', path.join(workDir, 'wiki_store'),
        '--force', '--redirects-complete'],
      cwd: appDir,
    },
    {
      name: 'rebuild the module data pages',
      cmd: 'node',
      args: ['scripts/wiki-xml-modules-to-json.mjs',
        path.join(workDir, 'wiki_store', 'pages.jsonl'),
        path.join(workDir, 'module-json-raw')],
      cwd: appDir,
    },
    {
      name: 'rebuild the app bundled wiki store',
      cmd: 'node',
      args: ['scripts/wiki-store/build-from-xml.mjs',
        path.join(workDir, 'wiki_store', 'pages.jsonl'),
        path.join(workDir, 'module-json'),
        path.join(workDir, 'bundled-raw')],
      cwd: appDir,
    },
  ]
}

function defaultCheckCommands(appDir, root = path.resolve(appDir, '..', '..')) {
  const files = [
    'tests/wiki-xml-modules.test.mjs',
    'tests/farming/wikiStoreBuildXml.test.mjs',
    'tests/data/verifiedRoutes.resources.test.mjs',
    'tests/data/verifiedRoutes.cosmetics.test.mjs',
    'tests/data/verifiedRoutes.other.test.mjs',
    'tests/farming/acquisitionText.test.mjs',
    'tests/farming/resourceAcquisition.test.mjs',
    'tests/task1684-xml-inputs.test.mjs',
    'tests/t168_4_diag.test.mjs',
    'tests/task38b-arcane-sources.test.mjs',
    'tests/task38e-arcane-de-chances.test.mjs',
    'tests/task38g-arcane-panel-lines.test.mjs',
    'tests/wiki-audit/task160.test.mjs',
  ]
  const list = files.map(file => ({
    name: file,
    kind: QUOTE_PROOF_CHECKS.has(file) ? 'quote-proof' : 'hard',
    cmd: 'node',
    args: ['--test', file],
    cwd: appDir,
    env: { WIKI_ROOT: root },
  }))
  list.push({
    name: 'tests/mock-ipc/arcane-sources-task38f.vt.jsx (screen check)',
    kind: 'hard',
    cmd: 'npx',
    args: ['vitest', 'run', 'arcane-sources-task38f'],
    cwd: path.join(appDir, 'tests', 'mock-ipc'),
    env: { SCREENS: 'Inventory', WIKI_ROOT: root },
  })
  return list
}

export function defaultItemRouteCommands(root, appDir) {
  return [
    {
      name: 'rebuild blueprint and research files',
      cmd: 'node',
      args: ['scripts/build-wiki-blueprints-research.mjs'],
      cwd: appDir,
      env: { WIKI_ROOT: root },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'rebuild sigils file',
      cmd: 'node',
      args: ['scripts/build-wiki-sigils.mjs'],
      cwd: appDir,
      env: { WIKI_ROOT: root },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'check hidden items',
      cmd: 'node',
      args: ['scripts/check-hidden-items.mjs'],
      cwd: appDir,
      env: { WIKI_ROOT: root },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
      nonFatal: true,
    },
    {
      name: 'rebuild resource sources file',
      cmd: 'node',
      args: ['scripts/build-wiki-resource-sources.mjs'],
      cwd: appDir,
      env: { WIKI_ROOT: root },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'rebuild Arcane baseline comparison',
      cmd: 'node',
      args: ['scripts/build-t38-comparison-from-xml.mjs'],
      cwd: appDir,
      env: {},
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'collect app routes',
      cmd: 'node',
      args: ['scripts/wiki-audit/app-routes.mjs'],
      cwd: appDir,
      env: { OUT: 'scripts/wiki-audit/out/app-routes.json' },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'audit item routes',
      cmd: 'node',
      args: ['scripts/wiki-audit/audit.mjs'],
      cwd: appDir,
      env: {},
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'build verified item routes',
      cmd: 'node',
      args: ['scripts/wiki-audit/make-verified-routes.mjs'],
      cwd: appDir,
      env: { AUDIT_REPORT: 'scripts/wiki-audit/out/audit-report.json' },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'verify item routes against saved wiki',
      cmd: 'node',
      args: ['scripts/verify-verified-routes-xml.mjs'],
      cwd: appDir,
      env: { WIKI_ROOT: root },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'merge verified item routes',
      cmd: '/usr/bin/python3',
      args: ['scripts/merge-verified-routes.py'],
      cwd: appDir,
      env: {},
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
    },
    {
      name: 'list wiki versus app disagreements',
      cmd: 'node',
      args: ['scripts/wiki-audit/generate-route-conflicts.mjs'],
      cwd: appDir,
      env: { WIKI_STORE_DIR: path.join(root, 'wiki_store') },
      timeoutMs: ITEM_ROUTE_TIMEOUT_MS,
      nonFatal: true,
    },
  ]
}

function parseJsonBuffer(buf, fallback) {
  if (!buf) return fallback
  try { return JSON.parse(buf.toString('utf8')) } catch { return fallback }
}

function countBaselineEntries(data) {
  if (Array.isArray(data)) return data.length
  if (Array.isArray(data?.results)) return data.results.length
  return 0
}

function diffItemRouteCategory(beforeObj, afterObj) {
  const added = []
  const lost = []
  const changed = []
  const firstText = entry => entry?.routes?.[0]?.text || '(no route text)'
  for (const id of Object.keys(afterObj).sort()) {
    const afterEntry = afterObj[id]
    if (!(id in beforeObj)) {
      added.push({ name: afterEntry?.name || id, text: firstText(afterEntry) })
    } else if (JSON.stringify(beforeObj[id]?.routes || []) !== JSON.stringify(afterEntry?.routes || [])) {
      changed.push({ name: afterEntry?.name || id, text: firstText(afterEntry) })
    }
  }
  for (const id of Object.keys(beforeObj).sort()) {
    if (!(id in afterObj)) {
      const beforeEntry = beforeObj[id]
      lost.push({ name: beforeEntry?.name || id, text: firstText(beforeEntry) })
    }
  }
  return { added, lost, changed }
}

function splitQuoteNotFoundLines(text) {
  const kept = []
  let quoteNotFoundCount = 0
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/quote not found/i.test(line)) quoteNotFoundCount += 1
    else if (line.trim()) kept.push(line)
  }
  return { keptText: kept.join('\n'), quoteNotFoundCount }
}

const VENDOR_FILE_NAME = 'wiki-vendors-acquisition.json'
const REREAD_DATA_SOURCES = [
  ['verified-all', 'src-tauri/data/assets/data/wiki-verified-all-acquisitions.json'],
  ['master', 'src-tauri/data/assets/data/wiki-master-acquisitions.json'],
]

// TASK-166: every update keeps a waiting list of wiki-versus-app disagreements (pairs the checker did not
// dismiss as noise). New ones are named in the log; ones that went away are dropped from the list.
const DISAGREEMENT_REPORT_FILE = 'scripts/wiki-audit/out/route-conflicts.json'
export async function updateDisagreementList({ appDir, updateHome, today, say }) {
  const reportPath = path.join(appDir, DISAGREEMENT_REPORT_FILE)
  if (!fs.existsSync(reportPath)) {
    say('Wiki versus app disagreements: the comparison file was not made in this update, so the waiting list is unchanged.')
    return { newCount: 0, totalWaiting: 0 }
  }
  const report = JSON.parse(await fsp.readFile(reportPath, 'utf8'))
  const current = new Map()
  for (const pair of report.routeConflictPairs || []) {
    if (pair.noise) continue
    const key = [pair.name, pair.proposedClass, String(pair.conflict || '').slice(0, 160)].join('|')
    current.set(key, { key, item: pair.name, category: pair.category, kind: pair.proposedClass, text: String(pair.conflict || '').slice(0, 300) })
  }
  const listPath = path.join(updateHome, 'disagreements-waiting.json')
  let before = []
  if (fs.existsSync(listPath)) {
    try {
      const parsed = JSON.parse(await fsp.readFile(listPath, 'utf8'))
      if (Array.isArray(parsed?.items)) before = parsed.items
    } catch (error) {
      say('Could not read the existing disagreement list (' + error.message + '); starting with an empty list.')
    }
  }
  const firstSeen = new Map(before.map(item => [item.key, item.firstSeen]))
  const items = [...current.values()].map(item => ({ ...item, firstSeen: firstSeen.get(item.key) || today }))
  items.sort((a, b) => a.item.localeCompare(b.item) || a.key.localeCompare(b.key))
  const fresh = items.filter(item => !firstSeen.has(item.key))
  await fsp.mkdir(updateHome, { recursive: true })
  const tmpPath = listPath + '.tmp-' + process.pid + '-' + Date.now()
  await fsp.writeFile(tmpPath, JSON.stringify({ items }, null, 2) + '\n', 'utf8')
  await fsp.rename(tmpPath, listPath)
  say('Wiki versus app disagreements: ' + fresh.length + ' new, ' + items.length + ' waiting in total (list: ' + listPath + ').')
  if (fresh.length > 0) {
    const names = fresh.slice(0, 30).map(item => item.item).join(', ')
    say('New disagreements: ' + names + (fresh.length > 30 ? ' ... and ' + (fresh.length - 30) + ' more' : ''))
  }
  return { newCount: fresh.length, totalWaiting: items.length }
}

async function updateRereadList({ appDir, updateHome, comparison, today, say }) {
  const keyToFiles = new Map()
  for (const [label, relPath] of REREAD_DATA_SOURCES) {
    const filePath = path.join(appDir, relPath)
    if (!fs.existsSync(filePath)) continue
    try {
      const parsed = JSON.parse(await fsp.readFile(filePath, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const key of Object.keys(parsed)) {
          const lower = key.toLowerCase()
          if (!keyToFiles.has(lower)) keyToFiles.set(lower, new Set())
          keyToFiles.get(lower).add(label)
        }
      }
    } catch (error) {
      say(`Could not read item details (${label}: ${error.message}); skipped.`)
    }
  }

  const matched = []
  const seenLower = new Set()
  for (const title of [...(comparison.changed || []), ...(comparison.added || [])]) {
    const lower = title.toLowerCase()
    const filesSet = keyToFiles.get(lower)
    if (!filesSet || seenLower.has(lower)) continue
    seenLower.add(lower)
    matched.push({ title, lower, files: [...filesSet] })
  }

  const rereadListPath = path.join(updateHome, 'reread-list.json')
  let items = []
  if (fs.existsSync(rereadListPath)) {
    try {
      const parsed = JSON.parse(await fsp.readFile(rereadListPath, 'utf8'))
      if (Array.isArray(parsed?.items)) {
        items = parsed.items.filter(item => item && typeof item.title === 'string')
      } else {
        say('Could not read the existing re-read list (invalid format); starting with an empty list.')
      }
    } catch (error) {
      say(`Could not read the existing re-read list (${error.message}); starting with an empty list.`)
    }
  }

  if (matched.length === 0) {
    say(`Items to re-read: none new (${items.length} waiting in total).`)
    return { newTitles: [], changedAgainCount: 0, totalWaiting: items.length }
  }

  const byLower = new Map()
  for (const item of items) {
    byLower.set(item.title.toLowerCase(), item)
  }

  const newTitles = []
  let changedAgainCount = 0
  for (const entry of matched) {
    const existing = byLower.get(entry.lower)
    if (existing) {
      existing.lastChanged = today
      existing.files = entry.files
      changedAgainCount += 1
    } else {
      const added = {
        title: entry.title,
        files: entry.files,
        firstSeen: today,
        lastChanged: today,
      }
      items.push(added)
      byLower.set(entry.lower, added)
      newTitles.push(entry.title)
    }
  }

  items.sort((a, b) => a.title.localeCompare(b.title))
  newTitles.sort((a, b) => a.localeCompare(b))

  await fsp.mkdir(updateHome, { recursive: true })
  const tmpPath = path.join(updateHome, `reread-list.json.tmp-${process.pid}-${Date.now()}`)
  await fsp.writeFile(tmpPath, `${JSON.stringify({ items }, null, 2)}\n`, 'utf8')
  await fsp.rename(tmpPath, rereadListPath)

  say(`Items to re-read: ${newTitles.length} new, ${changedAgainCount} changed again, ${items.length} waiting in total.`)
  if (newTitles.length > 0) {
    say(`New items to re-read: ${newTitles.slice(0, 30).join(', ')}${newTitles.length > 30 ? ` ... and ${newTitles.length - 30} more` : ''}`)
  }
  return { newTitles, changedAgainCount, totalWaiting: items.length }
}

export async function runUpdate(options = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const appDir = path.resolve(options.appDir || path.resolve(scriptDir, '..'))
  const root = path.resolve(options.root || process.env.WIKI_ROOT || path.resolve(appDir, '..', '..'))
  const dry = options.dry === true
  const now = options.now || (() => new Date())
  const minKeepRatio = options.minKeepRatio ?? DEFAULT_MIN_KEEP_RATIO
  const startedAt = now()
  const stamp = logStamp(startedAt)

  const updateHome = path.join(root, 'wiki_xml_export', 'update-home')
  const workDir = path.join(updateHome, 'work')
  const backupDir = path.join(updateHome, 'backup')
  const backupHistoryDir = path.join(updateHome, 'backup-history')
  const logsDir = path.join(updateHome, 'logs')
  const logFile = options.logFile || path.join(logsDir, `update-${stamp}.log`)
  const markerPath = path.join(backupDir, 'IN-PROGRESS')
  const scratchBackupDir = path.join(backupDir, 'scratch-places')

  const liveWikiStore = path.join(root, 'wiki_store')
  const liveModuleJson = path.join(root, 'wiki_xml_export', 'module-json')
  const liveBundled = path.join(appDir, 'src-tauri', 'data', 'assets', 'wiki-store')
  const bundledRelPrefix = path.relative(appDir, liveBundled).split(path.sep).join('/')
  const liveVendorFile = path.join(appDir, 'src-tauri', 'data', 'assets', 'data', VENDOR_FILE_NAME)
  const vendorRel = path.relative(appDir, liveVendorFile).split(path.sep).join('/')

  const result = {
    ok: false,
    dry,
    swapped: false,
    refused: false,
    reason: '',
    counts: null,
    changed: [],
    added: [],
    lost: [],
    appFilesChanged: [],
    restoredScratch: [],
    rereadNew: [],
    rereadWaiting: 0,
    parkedQuotes: [],
    heldItems: [],
    gapLines: [],
    ghAuth: null,
    logFile: null,
  }

  const log = []
  const say = line => log.push(String(line))
  async function writeLog() {
    await fsp.mkdir(path.dirname(logFile), { recursive: true })
    await fsp.writeFile(logFile, `${log.join('\n')}\n`, 'utf8')
    result.logFile = logFile
  }
  async function writeStatus() {
    try {
      await writeStatusFile(root, {
        now: now(),
        ok: result.ok,
        refused: result.refused,
        dry,
        swapped: result.swapped,
        counts: result.counts,
        reason: result.reason,
        parkedCount: result.parkedQuotes.length,
        parkedItems: result.parkedQuotes,
        heldItems: result.heldItems,
        gapLines: result.gapLines,
        ghAuth: result.ghAuth,
        ghPost: options.ghPostStatus || (dry ? 'not run (dry)' : 'not run'),
      })
    } catch (err) {
      say(`Could not write STATUS.txt: ${err.message}`)
    }
  }

  say(`Wiki update started ${startedAt.toISOString()}.`)
  say(`Wiki root: ${root}. App folder: ${appDir}.`)
  say(`Program path: ${process.execPath}.`)

  if (options.checkGhAuth !== false) {
    result.ghAuth = typeof options.checkGhAuth === 'function'
      ? await options.checkGhAuth()
      : await checkGhAuthStatus({ cwd: appDir })
    say(`GitHub sign-in check: ${result.ghAuth.ok ? 'ok' : `FAILED (${result.ghAuth.message})`}.`)
  }

  // STEP 0, RECOVER (skip on --dry so nothing on disk is touched).
  if (!dry && fs.existsSync(markerPath)) {
    let markerData = {}
    try { markerData = JSON.parse(await fsp.readFile(markerPath, 'utf8')) } catch { /* empty */ }
    const backupWikiStore = path.join(backupDir, 'wiki_store')
    const backupModuleJson = path.join(backupDir, 'module-json')
    const backupBundled = path.join(backupDir, 'app-wiki-store')

    if (fs.existsSync(backupWikiStore)) {
      await fsp.rm(liveWikiStore, { recursive: true, force: true })
      await fsp.mkdir(path.dirname(liveWikiStore), { recursive: true })
      await fsp.rename(backupWikiStore, liveWikiStore)
    }
    if (fs.existsSync(backupModuleJson)) {
      await fsp.rm(liveModuleJson, { recursive: true, force: true })
      await fsp.mkdir(path.dirname(liveModuleJson), { recursive: true })
      await fsp.rename(backupModuleJson, liveModuleJson)
    }
    if (Array.isArray(markerData.addedAppFiles)) {
      for (const rel of markerData.addedAppFiles) {
        await fsp.rm(path.join(liveBundled, rel), { force: true })
      }
    }
    if (fs.existsSync(backupBundled)) {
      await copyDirExact(backupBundled, liveBundled)
    }
    if (fs.existsSync(path.join(backupDir, 'vendors', VENDOR_FILE_NAME))) {
      await fsp.copyFile(path.join(backupDir, 'vendors', VENDOR_FILE_NAME), liveVendorFile)
    }
    const backupItemRoutes = path.join(backupDir, 'item-routes')
    if (fs.existsSync(backupItemRoutes)) {
      const backedUp = await snapshotDirFiles(backupItemRoutes)
      for (const rel of backedUp.keys()) {
        const dest = path.join(appDir, rel)
        await fsp.mkdir(path.dirname(dest), { recursive: true })
        await fsp.copyFile(path.join(backupItemRoutes, rel), dest)
      }
    }
    if (Array.isArray(markerData.addedItemRouteFiles)) {
      for (const rel of markerData.addedItemRouteFiles) {
        await fsp.rm(path.join(appDir, rel), { force: true })
      }
    }
    if (fs.existsSync(scratchBackupDir)) {
      await restoreScratchDir(path.join(appDir, 'tests', '.cache'), path.join(scratchBackupDir, 'tests', '.cache'), 'tests/.cache')
      await restoreScratchDir(path.join(appDir, 'evidence'), path.join(scratchBackupDir, 'evidence'), 'evidence')
      await restoreScratchDir(path.join(appDir, 'scripts', 'wiki-audit', 'out'), path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'out'), 'scripts/wiki-audit/out')
      await restoreScratchFile(path.join(appDir, 'scripts', 'wiki-audit', 'wiki-routes-skipped.md'), path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'wiki-routes-skipped.md'), 'scripts/wiki-audit/wiki-routes-skipped.md')
    }
    await fsp.rm(markerPath, { force: true })
    say('Recovered an interrupted earlier run from backup before starting.')
  }

  // Disk space check before staging/fetching (skip on --dry).
  if (!dry) {
    const minFree = options.minFreeBytes ?? MIN_FREE_DISK_BYTES
    const getFreeBytes = options.getFreeBytes || (async dir => {
      const s = await fsp.statfs(dir)
      return Number(s.bavail) * Number(s.bsize)
    })
    try {
      const freeBytes = await getFreeBytes(appDir)
      if (Number.isFinite(freeBytes) && freeBytes < minFree) {
        const freeGb = (freeBytes / (1024 * 1024 * 1024)).toFixed(2)
        result.refused = true
        result.reason = `Refused: less than 5 GB free disk space on the drive holding the app folder (${freeGb} GB free).`
        say(result.reason)
        await writeLog()
        await writeStatus()
        return result
      }
    } catch (err) {
      say(`Could not check free disk space: ${err.message}`)
    }
  }

  // STEP 1, FETCH.
  const fetchCommand = options.fetchCommand || defaultFetchCommand(root)
  const fetchExtraArgs = dry && !options.fetchCommand ? ['--dry'] : []
  const fetchTimeoutMs = options.fetchTimeoutMs ?? FETCH_TIMEOUT_MS
  const fetchResult = await runFetchWithRetry({
    maxTries: 4,
    baseDelayMs: options.fetchRetryDelayMs ?? 5000,
    sleep: options.sleep,
    onRetry: ({ attempt, maxTries, delayMs }) => {
      say(`Download hit rate limit/busy server; waiting ${Math.round(delayMs / 1000)} s before retry ${attempt + 1} of ${maxTries}.`)
    },
    runFetch: async attempt => {
      if (typeof options.onFetchAttempt === 'function') options.onFetchAttempt(attempt)
      return runCommand(fetchCommand, fetchExtraArgs, fetchTimeoutMs)
    },
  })
  say(`What was fetched: ${fetchCommand.cmd} ${[...(fetchCommand.args || []), ...fetchExtraArgs].join(' ')} (${fetchResult.ok ? 'ok' : 'FAILED'}).`)
  if (fetchResult.output.trim()) say(`Download output (last lines):\n${tail(fetchResult.output)}`)

  if (dry) {
    console.log('Dry run: nothing was changed.')
    console.log(`Ran the download step (${fetchResult.ok ? 'ok' : 'FAILED'}) and stopped there.`)
    console.log('A real run would then stage into update-home/work, settle noisy files, prove checks, apply with backup, and audit the app folder.')
    result.ok = fetchResult.ok
    result.swapped = false
    result.refused = !fetchResult.ok
    result.reason = fetchResult.ok
      ? 'Dry run: nothing was changed.'
      : 'Dry run: the download step failed, so nothing would be changed.'
    return result
  }

  if (!fetchResult.ok) {
    result.refused = true
    result.reason = fetchResult.timedOut
      ? `The wiki download step timed out after ${fetchTimeoutMs} ms, so nothing was changed.`
      : 'The wiki download step failed, so nothing was changed.'
    say(result.reason)
    await writeLog()
    await writeStatus()
    return result
  }

  // STEP 2, FOOTPRINT SNAPSHOT of appDir and root before anything else changes.
  const appSnapshotBefore = await snapshotDirFiles(appDir, { skipDirs: SNAPSHOT_SKIP_DIRS })
  const rootNamesBefore = new Set(fs.existsSync(root) ? await fsp.readdir(root) : [])
  await fsp.rm(scratchBackupDir, { recursive: true, force: true })
  await fsp.mkdir(scratchBackupDir, { recursive: true })
  const testsCacheDir = path.join(appDir, 'tests', '.cache')
  const evidenceDir = path.join(appDir, 'evidence')
  const auditOutDir = path.join(appDir, 'scripts', 'wiki-audit', 'out')
  const skippedRoutesFile = path.join(appDir, 'scripts', 'wiki-audit', 'wiki-routes-skipped.md')
  if (fs.existsSync(testsCacheDir)) await copyDirExact(testsCacheDir, path.join(scratchBackupDir, 'tests', '.cache'))
  if (fs.existsSync(evidenceDir)) await copyDirExact(evidenceDir, path.join(scratchBackupDir, 'evidence'))
  if (fs.existsSync(auditOutDir)) await copyDirExact(auditOutDir, path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'out'))
  if (fs.existsSync(skippedRoutesFile)) {
    const dst = path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'wiki-routes-skipped.md')
    await fsp.mkdir(path.dirname(dst), { recursive: true })
    await fsp.copyFile(skippedRoutesFile, dst)
  }

  // STEP 3, STAGE (in update-home/work).
  await fsp.rm(workDir, { recursive: true, force: true })
  await fsp.mkdir(workDir, { recursive: true })
  const buildCommands = options.buildCommands || defaultBuildCommands(root, appDir, workDir)

  async function runBuildStep(step) {
    if (!step) return true
    const stepResult = await runCommand(step, [], options.buildTimeoutMs ?? BUILD_TIMEOUT_MS)
    if (!stepResult.ok) {
      result.refused = true
      result.reason = stepResult.timedOut
        ? `The rebuild step "${step.name}" timed out, so nothing was swapped; staged files were left in ${workDir}.`
        : `The rebuild step "${step.name}" failed, so nothing was swapped; staged files were left in ${workDir}.`
      say(`The rebuild step "${step.name}" FAILED (exit code ${stepResult.code}${stepResult.timedOut ? ', timed out' : ''}).`)
      say(result.reason)
      if (stepResult.output.trim()) say(`Step output (last lines):\n${tail(stepResult.output)}`)
      await writeLog()
      await writeStatus()
      return false
    }
    return true
  }

  // 3a, 3b
  if (!(await runBuildStep(buildCommands[0]))) return result
  if (!(await runBuildStep(buildCommands[1]))) return result

  // 3c SETTLE module-json
  const stagedModuleJson = path.join(workDir, 'module-json')
  const moduleStats = await settleModuleJson(liveModuleJson, path.join(workDir, 'module-json-raw'), stagedModuleJson)
  say(`Data pages settled: ${moduleStats.replaced.length} replaced, ${moduleStats.added.length} added, ${moduleStats.keptNoisy.length} kept (only order/timestamp differed), ${moduleStats.keptIdentical.length} unchanged, ${moduleStats.noLongerProduced.length} no longer produced (kept).`)

  // 3d
  if (!(await runBuildStep(buildCommands[2]))) return result
  for (let i = 3; i < buildCommands.length; i++) {
    if (!(await runBuildStep(buildCommands[i]))) return result
  }

  // 3e SETTLE bundled wiki-store
  const stagedBundled = path.join(workDir, 'bundled')
  let bundledStats
  try {
    bundledStats = await settleBundledStore(liveBundled, path.join(workDir, 'bundled-raw'), stagedBundled)
  } catch (error) {
    result.refused = true
    result.reason = error.message
    say(`Refused during bundled wiki settle/verification: ${error.message}`)
    await writeLog()
    await writeStatus()
    return result
  }
  say(`Built-in wiki settled: ${bundledStats.replaced.length} replaced, ${bundledStats.added.length} added, ${bundledStats.removed.length} removed, ${bundledStats.keptNoisy.length} kept (only gzip/timestamp differed), ${bundledStats.keptIdentical.length} unchanged.`)

  // 3f ITEM DETAILS: the seller list the item screens show (adds new sellers and items from the wiki's vendor page, never removes).
  const stagedVendorFile = path.join(workDir, 'vendors', VENDOR_FILE_NAME)
  let vendorChanged = false
  try {
    const wikiVendorPage = path.join(stagedModuleJson, 'Module_Vendors_data.json')
    if (fs.existsSync(wikiVendorPage) && fs.existsSync(liveVendorFile)) {
      const wikiVendors = JSON.parse(await fsp.readFile(wikiVendorPage, 'utf8')).Vendors
      const existingVendors = JSON.parse(await fsp.readFile(liveVendorFile, 'utf8'))
      const merged = mergeVendors(wikiVendors, existingVendors)
      const vr = merged.report
      vendorChanged = vr.addedItems.length > 0 || vr.addedVendors.length > 0
      say(`Item details, seller list: ${vr.addedItems.length} items added, ${vr.addedVendors.length} items got a new seller, ${vr.heldNotOnWiki.length} items kept that the wiki's vendor page does not list (held, never removed).`)
      for (const x of vr.addedItems) say(`  New item with sellers: ${x.item}: ${x.vendors.join(', ')}`)
      for (const x of vr.addedVendors) say(`  New seller for ${x.item}: ${x.vendors.join(', ')}`)
      if (vendorChanged) {
        await fsp.mkdir(path.dirname(stagedVendorFile), { recursive: true })
        await fsp.writeFile(stagedVendorFile, `${JSON.stringify(merged.result, null, 2)}\n`, 'utf8')
      }
    } else {
      say('Item details, seller list: skipped (the vendor page or the seller list is not there).')
    }
  } catch (error) {
    result.refused = true
    result.reason = `Refused: the seller list could not be rebuilt (${error.message}); nothing was swapped.`
    say(result.reason)
    await writeLog()
    await writeStatus()
    return result
  }

  // STEP 4, COMPARE AND GUARD.
  const stagedWikiStore = path.join(workDir, 'wiki_store')
  const comparison = await compareStores(path.join(liveWikiStore, 'pages.jsonl'), path.join(stagedWikiStore, 'pages.jsonl'))
  result.counts = comparison.counts
  result.changed = comparison.changed
  result.added = comparison.added
  result.lost = comparison.lost
  say(`The old saved wiki has ${comparison.counts.oldPages} pages; the rebuilt one has ${comparison.counts.newPages} pages.`)
  say(`${comparison.counts.changed} pages changed, ${comparison.counts.added} added, ${comparison.counts.lost} lost.`)
  for (const [label, titles] of [['changed', comparison.changed], ['added', comparison.added], ['lost', comparison.lost]]) {
    if (!titles.length) continue
    say(`Pages ${label} (up to ${MAX_TITLES_IN_LOG} listed): ${titles.slice(0, MAX_TITLES_IN_LOG).join(', ')}${titles.length > MAX_TITLES_IN_LOG ? ` ... and ${titles.length - MAX_TITLES_IN_LOG} more` : ''}`)
  }

  if (comparison.counts.newPages === 0 || (comparison.counts.oldPages > 0 && comparison.counts.newPages < comparison.counts.oldPages * minKeepRatio)) {
    result.refused = true
    result.reason = comparison.counts.newPages === 0
      ? 'Refused: the rebuilt wiki is empty (never overwrite good data with nothing).'
      : `Refused: the rebuilt wiki shrank too much (${comparison.counts.newPages} of ${comparison.counts.oldPages} pages, below ${minKeepRatio * 100}%).`
    say(result.reason)
    await writeLog()
    await writeStatus()
    return result
  }

  const contentGuard = await checkPageContentGuard(
    path.join(liveWikiStore, 'pages.jsonl'),
    path.join(stagedWikiStore, 'pages.jsonl'),
    options,
  )
  if (!contentGuard.ok) {
    result.refused = true
    result.reason = contentGuard.reason
    say(result.reason)
    await writeLog()
    await writeStatus()
    return result
  }

  const changedAppFilesRel = [
    ...bundledStats.replaced.map(f => `modules/${f}`),
    ...bundledStats.added.map(f => `modules/${f}`),
    ...bundledStats.removed.map(f => `modules/${f}`),
  ]
  if (bundledStats.indexChanged) changedAppFilesRel.push('index.json')
  const appFootprint = [...changedAppFilesRel.map(rel => `${bundledRelPrefix}/${rel}`), ...(vendorChanged ? [vendorRel] : [])].sort()
  result.appFilesChanged = appFootprint

  const nothingChanged = comparison.counts.changed === 0 && comparison.counts.added === 0 && comparison.counts.lost === 0 &&
    moduleStats.replaced.length === 0 && moduleStats.added.length === 0 && appFootprint.length === 0 && !vendorChanged

  if (nothingChanged) {
    result.ok = true
    result.swapped = false
    result.reason = 'Nothing really changed (only order or timestamps differed), so nothing was swapped.'
    say(result.reason)
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {})
    await fsp.rm(scratchBackupDir, { recursive: true, force: true }).catch(() => {})
    await writeLog()
    await writeStatus()
    console.log(result.reason)
    return result
  }

  say(`App footprint (exact app-folder files that will change): ${appFootprint.length ? appFootprint.join(', ') : 'none'}.`)

  // Pre-compute staged hashes before Step 5 moves stagedWikiStore.
  const stagedPagesHash = fs.existsSync(path.join(stagedWikiStore, 'pages.jsonl'))
    ? (await sha256File(path.join(stagedWikiStore, 'pages.jsonl'))).sha256
    : null
  const stagedBundledHashes = await snapshotDirFiles(stagedBundled)

  // STEP 6 (part 1): Baseline checks against OLD live copy.
  const checkCommands = options.checkCommands || defaultCheckCommands(appDir, root)
  const baseline = []
  for (const check of checkCommands) {
    const checkResult = await runCommand(check, [], CHECK_TIMEOUT_MS)
    baseline.push({ check, checkResult })
    say(`Baseline check ${check.name}: ${checkResult.ok ? 'passed.' : 'already failing before the update.'}`)
  }
  // Saved quotes that already do not match the OLD wiki: they must not count towards the "too many new stale quotes" limit.
  let baselineUnsupported = new Set()
  try {
    baselineUnsupported = new Set(findUnsupportedQuotes({ appDir, root }).map(item => item.key + '|' + item.page))
  } catch (err) {
    say(`Could not list saved quotes that already fail on the old wiki: ${err.message}`)
  }

  // Keep the evidence the OLD wiki produced, so the log can show what the screens say differently because of the update only.
  const evidenceAfterBaseline = path.join(workDir, 'evidence-after-baseline')
  if (fs.existsSync(evidenceDir)) await copyDirExact(evidenceDir, evidenceAfterBaseline)

  // STEP 5, APPLY (with backup and IN-PROGRESS marker).
  const backupWikiStore = path.join(backupDir, 'wiki_store')
  const backupModuleJson = path.join(backupDir, 'module-json')
  const backupBundled = path.join(backupDir, 'app-wiki-store')
  const backupVendors = path.join(backupDir, 'vendors')
  const backupItemRoutes = path.join(backupDir, 'item-routes')
  await archivePreviousBackup([
    ['wiki_store', backupWikiStore],
    ['module-json', backupModuleJson],
    ['app-wiki-store', backupBundled],
    ['vendors', backupVendors],
    ['item-routes', backupItemRoutes],
  ], backupHistoryDir, say)
  await fsp.rm(backupVendors, { recursive: true, force: true })
  await fsp.rm(backupWikiStore, { recursive: true, force: true })
  await fsp.rm(backupModuleJson, { recursive: true, force: true })
  await fsp.rm(backupBundled, { recursive: true, force: true })
  await fsp.rm(backupItemRoutes, { recursive: true, force: true })

  const addedAppFiles = bundledStats.added.map(f => `modules/${f}`)
  const replacedAppFiles = [
    ...bundledStats.replaced.map(f => `modules/${f}`),
    ...(bundledStats.indexChanged ? ['index.json'] : []),
  ]
  const deletedAppFiles = bundledStats.removed.map(f => `modules/${f}`)
  const addedItemRouteFiles = ITEM_ROUTE_OUTPUT_FILES.filter(rel => !fs.existsSync(path.join(appDir, rel)))
  await fsp.writeFile(markerPath, JSON.stringify({ startedAt: startedAt.toISOString(), addedAppFiles, replacedAppFiles, deletedAppFiles, addedItemRouteFiles }), 'utf8')

  let swappedStore = false
  let swappedModules = false
  let appliedBundled = false
  let appliedVendors = false
  let appliedItemRoutes = false

  async function rollback(why) {
    const refusedDir = path.join(workDir, `refused-${stamp}`)
    await fsp.mkdir(refusedDir, { recursive: true })
    if (swappedStore) {
      if (fs.existsSync(liveWikiStore)) await fsp.rename(liveWikiStore, path.join(refusedDir, 'wiki_store'))
      if (fs.existsSync(backupWikiStore)) await fsp.rename(backupWikiStore, liveWikiStore)
    }
    if (swappedModules) {
      if (fs.existsSync(liveModuleJson)) await fsp.rename(liveModuleJson, path.join(refusedDir, 'module-json'))
      if (fs.existsSync(backupModuleJson)) await fsp.rename(backupModuleJson, liveModuleJson)
    }
    if (appliedBundled) {
      for (const rel of addedAppFiles) {
        await fsp.rm(path.join(liveBundled, rel), { force: true })
      }
      if (fs.existsSync(backupBundled)) {
        await copyDirExact(backupBundled, liveBundled)
      }
    }
    if (appliedVendors && fs.existsSync(path.join(backupVendors, VENDOR_FILE_NAME))) {
      await fsp.copyFile(path.join(backupVendors, VENDOR_FILE_NAME), liveVendorFile)
    }
    if (appliedItemRoutes) {
      for (const rel of ITEM_ROUTE_OUTPUT_FILES) {
        const backedUpFile = path.join(backupItemRoutes, rel)
        const liveFile = path.join(appDir, rel)
        if (fs.existsSync(backedUpFile)) {
          await fsp.mkdir(path.dirname(liveFile), { recursive: true })
          await fsp.copyFile(backedUpFile, liveFile)
        } else if (addedItemRouteFiles.includes(rel)) {
          await fsp.rm(liveFile, { force: true })
        }
      }
    }
    const r1 = await restoreScratchDir(testsCacheDir, path.join(scratchBackupDir, 'tests', '.cache'), 'tests/.cache')
    const r2 = await restoreScratchDir(evidenceDir, path.join(scratchBackupDir, 'evidence'), 'evidence')
    const r3 = await restoreScratchDir(auditOutDir, path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'out'), 'scripts/wiki-audit/out')
    const r4 = await restoreScratchFile(skippedRoutesFile, path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'wiki-routes-skipped.md'), 'scripts/wiki-audit/wiki-routes-skipped.md')
    result.restoredScratch = [...new Set([...result.restoredScratch, ...r1, ...r2, ...r3, ...r4])]
    const afterRollback = await snapshotDirFiles(appDir, { skipDirs: SNAPSHOT_SKIP_DIRS })
    const rollbackDiff = compareFileMaps(appSnapshotBefore, afterRollback)
    say(`Rollback verification: ${rollbackDiff.length === 0 ? 'app folder matches the before-snapshot byte for byte.' : `WARNING: ${rollbackDiff.length} file(s) still differ.`}`)
    await fsp.rm(markerPath, { force: true })
    result.refused = true
    result.swapped = false
    result.ok = false
    result.appFilesChanged = []
    result.reason = why
    say(why)
    say(`The refused staged copy was kept at ${refusedDir} for inspection.`)
    await writeLog()
    await writeStatus()
  }

  try {
    await fsp.mkdir(path.dirname(liveWikiStore), { recursive: true })
    await fsp.rename(liveWikiStore, backupWikiStore)
    await fsp.rename(stagedWikiStore, liveWikiStore)
    swappedStore = true

    if (fs.existsSync(liveModuleJson)) await fsp.rename(liveModuleJson, backupModuleJson)
    await fsp.mkdir(path.dirname(liveModuleJson), { recursive: true })
    await fsp.rename(stagedModuleJson, liveModuleJson)
    swappedModules = true

    if (vendorChanged) {
      await fsp.mkdir(backupVendors, { recursive: true })
      await fsp.copyFile(liveVendorFile, path.join(backupVendors, VENDOR_FILE_NAME))
      appliedVendors = true
      await fsp.copyFile(stagedVendorFile, liveVendorFile)
    }

    if (changedAppFilesRel.length > 0) {
      await fsp.mkdir(backupBundled, { recursive: true })
      for (const rel of [...replacedAppFiles, ...deletedAppFiles]) {
        const src = path.join(liveBundled, rel)
        if (fs.existsSync(src)) {
          const dst = path.join(backupBundled, rel)
          await fsp.mkdir(path.dirname(dst), { recursive: true })
          await fsp.copyFile(src, dst)
        }
      }
      appliedBundled = true
      for (const rel of [...replacedAppFiles, ...addedAppFiles]) {
        const src = path.join(stagedBundled, rel)
        const dst = path.join(liveBundled, rel)
        await fsp.mkdir(path.dirname(dst), { recursive: true })
        await fsp.copyFile(src, dst)
      }
      for (const rel of deletedAppFiles) {
        await fsp.rm(path.join(liveBundled, rel), { force: true })
      }
    }
  } catch (error) {
    // A failure between "live moved to backup" and "staged moved in" leaves the live folder missing: put it back first.
    if (!swappedStore && fs.existsSync(backupWikiStore) && !fs.existsSync(liveWikiStore)) await fsp.rename(backupWikiStore, liveWikiStore)
    if (!swappedModules && fs.existsSync(backupModuleJson) && !fs.existsSync(liveModuleJson)) await fsp.rename(backupModuleJson, liveModuleJson)
    await rollback(`Swapping the new wiki in failed (${error.message}); the previous wiki was put back.`)
    return result
  }

  // 3g ITEM ROUTES: run after the new saved wiki is live, with backup and rollback.
  const itemRouteCommands = options.itemRouteCommands ?? defaultItemRouteCommands(root, appDir)
  if (itemRouteCommands.length > 0) {
    const itemRouteBeforeBufs = new Map()
    for (const rel of ITEM_ROUTE_OUTPUT_FILES) {
      const liveFile = path.join(appDir, rel)
      if (fs.existsSync(liveFile)) {
        const buf = await fsp.readFile(liveFile)
        itemRouteBeforeBufs.set(rel, buf)
        const dst = path.join(backupItemRoutes, rel)
        await fsp.mkdir(path.dirname(dst), { recursive: true })
        await fsp.copyFile(liveFile, dst)
      } else {
        itemRouteBeforeBufs.set(rel, null)
      }
    }
    appliedItemRoutes = true
    say('Item routes: the sentence-template builder (it reads the override file kept inside the app, not the wiki) is not part of this refresh.')

    for (const step of itemRouteCommands) {
      const stepResult = await runCommand(step, [], step.timeoutMs ?? ITEM_ROUTE_TIMEOUT_MS)
      const { keptText, quoteNotFoundCount } = splitQuoteNotFoundLines(stepResult.output)
      if (quoteNotFoundCount > 0) {
        say(`Item routes check "${step.name}": ${quoteNotFoundCount} quote not found.`)
      }
      if (!stepResult.ok) {
        const whyDetail = stepResult.timedOut ? 'timed out' : `exit code ${stepResult.code}`
        say(`The item-route step "${step.name}" FAILED (${whyDetail}).`)
        if (keptText) say(`Step output (last lines):\n${tail(keptText)}`)
        if (step.nonFatal) {
          say(`This step only reports; it does not stop the update, so the rest continues.`)
          continue
        }
        await rollback(`The item-route step "${step.name}" failed (${whyDetail}), so the previous saved wiki and item routes were put back.`)
        return result
      }
      // The rebuild steps print short plain-English summaries (counts, names left out); keep them in the log.
      // The hidden-items check is not a rebuild but its report lines belong in the log too.
      if (/^rebuild /.test(step.name) || step.name === 'check hidden items') {
        for (const line of keptText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 12)) say(line)
      }
    }

    const keptById = new Map()
    const firstRouteText = entry => entry?.routes?.[0]?.text || '(no route text)'
    for (const rel of [...ITEM_ROUTE_CATEGORY_FILES, ITEM_ROUTE_MERGED_FILE]) {
      const beforeBuf = itemRouteBeforeBufs.get(rel)
      if (!beforeBuf) continue
      const beforeObj = parseJsonBuffer(beforeBuf, null)
      if (!beforeObj || typeof beforeObj !== 'object' || Array.isArray(beforeObj)) continue
      const liveFile = path.join(appDir, rel)
      const afterObjRaw = fs.existsSync(liveFile) ? parseJsonBuffer(await fsp.readFile(liveFile), null) : null
      const afterObj = (afterObjRaw && typeof afterObjRaw === 'object' && !Array.isArray(afterObjRaw)) ? { ...afterObjRaw } : {}
      let restoredCount = 0
      for (const id of Object.keys(beforeObj).sort()) {
        if (!(id in afterObj)) {
          afterObj[id] = beforeObj[id]
          restoredCount += 1
          if (!keptById.has(id)) {
            keptById.set(id, { name: beforeObj[id]?.name || id, text: firstRouteText(beforeObj[id]) })
          }
        }
      }
      if (restoredCount > 0) {
        const sorted = Object.fromEntries(Object.entries(afterObj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        await fsp.mkdir(path.dirname(liveFile), { recursive: true })
        await fsp.writeFile(liveFile, `${JSON.stringify(sorted, null, 1)}\n`, 'utf8')
      }
    }

    const changedItemRouteFiles = []
    for (const rel of ITEM_ROUTE_OUTPUT_FILES) {
      const liveFile = path.join(appDir, rel)
      const beforeBuf = itemRouteBeforeBufs.get(rel)
      const afterBuf = fs.existsSync(liveFile) ? await fsp.readFile(liveFile) : null
      if (beforeBuf === null && afterBuf === null) continue
      if (beforeBuf === null || afterBuf === null || Buffer.compare(beforeBuf, afterBuf) !== 0) {
        changedItemRouteFiles.push(rel)
      }
    }

    if (changedItemRouteFiles.length === 0 && keptById.size === 0) {
      await fsp.rm(backupItemRoutes, { recursive: true, force: true })
      say('Item routes: no changes.')
    } else {
      const categoryDiffs = []
      for (const rel of ITEM_ROUTE_CATEGORY_FILES) {
        const beforeObj = parseJsonBuffer(itemRouteBeforeBufs.get(rel), {})
        const liveFile = path.join(appDir, rel)
        const afterObj = fs.existsSync(liveFile) ? parseJsonBuffer(await fsp.readFile(liveFile), {}) : {}
        categoryDiffs.push(diffItemRouteCategory(beforeObj, afterObj))
      }

      for (const rel of changedItemRouteFiles) {
        if (!appFootprint.includes(rel)) appFootprint.push(rel)
      }
      appFootprint.sort()
      result.appFilesChanged = [...appFootprint]

      if (keptById.size > 0) {
        const keptList = [...keptById.values()]
        say(`Item routes: kept ${keptList.length} routes the wiki no longer gives`)
        for (const item of keptList.slice(0, 10)) {
          say(`  Kept item route: ${item.name}: ${item.text}`)
        }
        result.heldItems.push(`kept ${keptList.length} item routes (${keptList.slice(0, 10).map(item => item.name).join(', ')})`)
      }

      for (const diff of categoryDiffs) {
        say(`Item routes: ${diff.added.length} items added, ${diff.lost.length} items lost, ${diff.changed.length} items with changed routes.`)
        for (const [label, list] of [['New item route', diff.added], ['Lost item route', diff.lost], ['Changed item route', diff.changed]]) {
          for (const item of list.slice(0, MAX_ITEM_ROUTE_DIFF_LINES)) {
            say(`  ${label}: ${item.name}: ${item.text}`)
          }
          if (list.length > MAX_ITEM_ROUTE_DIFF_LINES) {
            say(`  and ${list.length - MAX_ITEM_ROUTE_DIFF_LINES} more`)
          }
        }
      }

      const beforeBase = parseJsonBuffer(itemRouteBeforeBufs.get(ITEM_ROUTE_BASELINE_FILE), null)
      const liveBaseFile = path.join(appDir, ITEM_ROUTE_BASELINE_FILE)
      const afterBase = fs.existsSync(liveBaseFile) ? parseJsonBuffer(await fsp.readFile(liveBaseFile), null) : null
      say(`Arcane baseline: ${countBaselineEntries(beforeBase)} entries before, ${countBaselineEntries(afterBase)} after.`)
    }
  }

  // 3h GAP LIST: run the per-item check on the live app data and list every item with a gap (never changes data).
  if (options.itemRouteCommands === undefined && !dry) {
    try {
      const homeDir = path.join(root, 'wiki_xml_export', 'update-home', 'completeness')
      await fsp.mkdir(homeDir, { recursive: true })
      const rowsFile = path.join(homeDir, 'latest-rows.json')
      const keysFile = path.join(homeDir, 'latest-keys.json')
      const dataDir = process.env.PREVIEW_DATA_DIR || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data')
      const gapRun = await runCommand({ name: 'completeness gap list', cmd: 'node', args: ['scripts/check-completeness.mjs', '--full', '--json', rowsFile], cwd: appDir, env: { PREVIEW_DATA_DIR: dataDir } }, [], GAP_LIST_TIMEOUT_MS)
      if (!fs.existsSync(rowsFile) || (await fsp.stat(rowsFile)).mtimeMs < startedAt.getTime()) {
        say('Gap list: the per-item check did not produce a list (' + (gapRun.timedOut ? 'timed out' : 'exit code ' + gapRun.code) + '); nothing was changed.')
      } else {
        const rows = JSON.parse(await fsp.readFile(rowsFile, 'utf8'))
        const previousKeys = fs.existsSync(keysFile) ? JSON.parse(await fsp.readFile(keysFile, 'utf8')) : []
        const hidden = JSON.parse(await fsp.readFile(path.join(appDir, 'src-tauri/data/assets/data/placeholder-exceptions.json'), 'utf8')).items.map(i => i.name)
        const gap = buildGapList({ rows, previousKeys, hiddenNames: hidden, canaries: ['Brysko'] })
        await fsp.writeFile(path.join(homeDir, localDateStamp(now()) + '-full-gaps.txt'), gap.lines.join('\n') + '\n', 'utf8')
        await fsp.writeFile(keysFile, JSON.stringify(gap.keys), 'utf8')
        result.gapLines = gap.lines
        say('Gap list: ' + gap.total + ' items have a gap (' + gap.hiddenCount + ' hidden on purpose). Full list saved in update-home/completeness.')
        for (const line of gap.canaryLines) say('Gap list proof: ' + line)
      }
    } catch (err) {
      say('Gap list: could not be made (' + err.message + '); nothing was changed.')
    }
  }

  // STEP 6 (part 2): Run checks against NEW copy, diff evidence, and tidy up scratch places.
  let refusal = null
  for (const { check, checkResult: baselineResult } of baseline) {
    const checkResult = await runCommand(check, [], CHECK_TIMEOUT_MS)
    if (checkResult.ok) {
      say(`Check ${check.name}: passed on the new wiki.`)
      continue
    }
    if (!baselineResult.ok) {
      say(`Check ${check.name}: still failing (already failing before the update, does not block).`)
      continue
    }
    const isQuoteProof = check.kind === 'quote-proof' || QUOTE_PROOF_CHECKS.has(check.name)
    if (isQuoteProof && !checkResult.timedOut) {
      const unsupported = findUnsupportedQuotes({ appDir, root })
      const alreadyParked = loadParkedQuoteSet(needsRereadPath(root))
      const newlyStale = unsupported.filter(item =>
        !baselineUnsupported.has(item.key + '|' + item.page) && !isParkedQuote(alreadyParked, item.key, item.page, item.quote))
      if (newlyStale.length > (options.maxNewParkedQuotes ?? MAX_NEW_PARKED_QUOTES)) {
        say(`${newlyStale.length} saved quotes stopped matching in one run (limit ${options.maxNewParkedQuotes ?? MAX_NEW_PARKED_QUOTES}); this looks like a broken download, so the update is refused.`)
      } else if (unsupported.length > 0) {
        const parked = await appendNeedsReread({
          root,
          entries: unsupported,
          today: localDateStamp(now()),
        })
        for (const item of parked.added) {
          say(`Parked stale quote for ${item.key} on page "${item.page}": ${item.reason} (old quote: "${item.quote}").`)
          result.parkedQuotes.push(item)
        }
        const recheck = await runCommand(check, [], CHECK_TIMEOUT_MS)
        if (recheck.ok) {
          say(`Check ${check.name}: passed after parking ${parked.added.length} stale quote(s) in needs-reread.json.`)
          continue
        }
      }
    }
    refusal = { check, checkResult }
    say(`Check ${check.name} FAILED after the update.`)
    say(`Its output (last 20 lines):\n${tail(checkResult.output, 20)}`)
    break
  }

  // Compare evidence before restoring it.
  const evidenceDiffs = await diffEvidenceDirs(fs.existsSync(evidenceAfterBaseline) ? evidenceAfterBaseline : path.join(scratchBackupDir, 'evidence'), evidenceDir)
  if (evidenceDiffs.length > 0) {
    say('What the screens would now say differently:')
    for (const d of evidenceDiffs) {
      say(`  File ${d.file}:`)
      for (const line of d.removed) say(`    - ${line}`)
      for (const line of d.added) say(`    + ${line}`)
    }
  }

  // Restore scratch places (even if a check failed).
  const rCache = await restoreScratchDir(testsCacheDir, path.join(scratchBackupDir, 'tests', '.cache'), 'tests/.cache')
  const rEvidence = await restoreScratchDir(evidenceDir, path.join(scratchBackupDir, 'evidence'), 'evidence')
  const rAuditOut = await restoreScratchDir(auditOutDir, path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'out'), 'scripts/wiki-audit/out')
  const rSkipped = await restoreScratchFile(skippedRoutesFile, path.join(scratchBackupDir, 'scripts', 'wiki-audit', 'wiki-routes-skipped.md'), 'scripts/wiki-audit/wiki-routes-skipped.md')
  result.restoredScratch = [...rCache, ...rEvidence, ...rAuditOut, ...rSkipped]

  if (refusal) {
    await rollback(`The check "${refusal.check.name}" failed after the update, so the previous saved wiki was put back and the live copy is identical to before.`)
    return result
  }

  // STEP 7, AUDIT (blast radius).
  const appSnapshotAfter = await snapshotDirFiles(appDir, { skipDirs: SNAPSHOT_SKIP_DIRS })
  const unexpectedAppChanges = compareFileMaps(appSnapshotBefore, appSnapshotAfter, new Set(appFootprint))
  if (unexpectedAppChanges.length > 0) {
    const first = unexpectedAppChanges[0]
    await rollback(`Audit refused: unexpected file change in app folder (${first.path}: ${first.kind}); rolled back.`)
    return result
  }

  const rootNamesAfter = new Set(fs.existsSync(root) ? await fsp.readdir(root) : [])
  const unexpectedRootNames = [...rootNamesAfter].filter(name => !rootNamesBefore.has(name) && name !== 'wiki_store' && name !== 'wiki_xml_export')
  if (unexpectedRootNames.length > 0) {
    await rollback(`Audit refused: unexpected new top-level entry in root (${unexpectedRootNames.join(', ')}); rolled back.`)
    return result
  }

  if (stagedPagesHash !== null) {
    const livePagesHash = fs.existsSync(path.join(liveWikiStore, 'pages.jsonl'))
      ? (await sha256File(path.join(liveWikiStore, 'pages.jsonl'))).sha256
      : null
    if (livePagesHash !== stagedPagesHash) {
      await rollback('Audit refused: live wiki_store/pages.jsonl sha256 does not match staged version; rolled back.')
      return result
    }
  }

  const liveBundledHashes = await snapshotDirFiles(liveBundled)
  const bundledMismatch = compareFileMaps(stagedBundledHashes, liveBundledHashes)
  if (bundledMismatch.length > 0) {
    await rollback(`Audit refused: live built-in wiki mismatch (${bundledMismatch[0].path}); rolled back.`)
    return result
  }

  // STEP 8, FINISH.
  await fsp.rm(markerPath, { force: true })
  await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {})
  await fsp.rm(scratchBackupDir, { recursive: true, force: true }).catch(() => {})

  result.ok = true
  result.swapped = true
  say('All checks and audit passed, so the new saved wiki is now live.')
  say(`A backup of the previous wiki is kept at ${backupDir}, and the last 7 days of backups are kept.`)
  if (appFootprint.length > 0) {
    say(`The app's built-in wiki changed (${appFootprint.length} files): it needs a rebuild and install to use it.`)
  }
  let rereadSummary = { newTitles: [], changedAgainCount: 0, totalWaiting: 0 }
  try {
    rereadSummary = await updateRereadList({
      appDir,
      updateHome,
      comparison,
      today: localDateStamp(now()),
      say,
    })
    result.rereadNew = rereadSummary.newTitles
    result.rereadWaiting = rereadSummary.totalWaiting
  } catch (error) {
    say(`Could not update the re-read list: ${error.message}`)
  }
  try {
    const disagreements = await updateDisagreementList({ appDir, updateHome, today: localDateStamp(now()), say })
    result.disagreementsNew = disagreements.newCount
    result.disagreementsWaiting = disagreements.totalWaiting
  } catch (error) {
    say('Could not update the disagreement list: ' + error.message)
  }
  await writeLog()
  await writeStatus()

  console.log('Wiki update finished: the new saved wiki passed every check and audit and is now live.')
  console.log(`Summary written to ${result.logFile}.`)
  if (appFootprint.length > 0) {
    console.log(`The app's built-in wiki changed (${appFootprint.length} files): it needs a rebuild and install to use it.`)
  }
  if (rereadSummary.newTitles.length > 0 || rereadSummary.changedAgainCount > 0) {
    console.log(`${rereadSummary.newTitles.length} items in the saved item details have a changed wiki page and are on the re-read list.`)
  }
  return result
}

async function main() {
  const args = process.argv.slice(2)
  let dry = false
  let logFile
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--dry') dry = true
    else if (arg === '--log-file') logFile = args[++i]
    else if (arg === '--help') {
      console.log('Usage: node scripts/wiki-update.mjs [--dry] [--log-file PATH]')
      return
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  await runUpdate({ dry, logFile })
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) main().catch(error => { console.error(`wiki-update: ${error.message}`); process.exitCode = 1 })

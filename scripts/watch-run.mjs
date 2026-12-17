#!/usr/bin/env node
// Runner that timers call to check official game data or update the saved wiki,
// then post alerts and a heartbeat status note to GitHub issues.
//
// Usage:
//   node scripts/watch-run.mjs game|wiki [--dry]

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { alertsFromDeWatch, assertPublicSafe, postAlert as ghPostAlert, postHeartbeat as ghPostHeartbeat } from './gh-alert.mjs'
import { buildDailyRecord } from './daily-record.mjs'
import { checkGhAuthStatus, writeStatusFile } from './lib/wiki-status.mjs'
import { runWatchdog } from './lib/wiki-update-watchdog.mjs'
import { runCoverageReport } from './lib/official-coverage-report.mjs'

const GH_TIMEOUT_MS = 30000

const GENERIC_REFUSAL_REASON = 'The reason is in the log on the computer.'

function pad(value) {
  return String(value).padStart(2, '0')
}

function utcStamp(now) {
  const d = now ? new Date(now) : new Date()
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

function lastCheckLine(now) {
  return `Last check: ${utcStamp(now)}`
}

function formatNewItemsText(names, now) {
  const header = `# new items since the last daily run (${utcStamp(now)})`
  return [header, ...names].join('\n') + '\n'
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

function isPublicSafe(text) {
  try {
    assertPublicSafe(text)
    return true
  } catch {
    return false
  }
}

function formatWikiCounts(counts) {
  if (!counts || typeof counts !== 'object') return ''
  const parts = []
  if (Number.isFinite(counts.oldPages)) parts.push(`${counts.oldPages} old pages`)
  if (Number.isFinite(counts.newPages)) parts.push(`${counts.newPages} new pages`)
  const deltas = []
  if (Number.isFinite(counts.changed)) deltas.push(`${counts.changed} changed`)
  if (Number.isFinite(counts.added)) deltas.push(`${counts.added} added`)
  if (Number.isFinite(counts.lost)) deltas.push(`${counts.lost} lost`)
  if (parts.length === 0 && deltas.length === 0) return ''
  if (parts.length > 0 && deltas.length > 0) return `Page counts: ${parts.join(', ')} (${deltas.join(', ')}).`
  if (parts.length > 0) return `Page counts: ${parts.join(', ')}.`
  return `Page counts: ${deltas.join(', ')}.`
}

export async function runWatchRun({ mode, deps, now = null, dry = false }) {
  if (mode !== 'game' && mode !== 'wiki') {
    throw new Error(`Unknown mode "${mode}". Use "game" or "wiki".`)
  }
  if (!deps || typeof deps !== 'object') {
    throw new Error('runWatchRun requires a deps object.')
  }

  const log = typeof deps.log === 'function' ? deps.log : () => {}
  const dryFlag = dry === true
  const lines = []
  let posted = 0
  let failed = 0
  let checkOk = true
  const postErrors = []

  async function tryPostAlert(args) {
    try {
      await deps.postAlert({ ...args, dry: dryFlag })
      posted++
    } catch (err) {
      failed++
      const errMsg = err && err.message ? err.message : String(err)
      postErrors.push(errMsg)
      const msg = `Failed to post alert "${args.key}": ${errMsg}`
      log(msg)
      lines.push(msg)
    }
  }

  async function tryPostHeartbeat(text) {
    try {
      await deps.postHeartbeat({ text, dry: dryFlag })
      posted++
    } catch (err) {
      failed++
      const errMsg = err && err.message ? err.message : String(err)
      postErrors.push(errMsg)
      const msg = `Failed to post heartbeat: ${errMsg}`
      log(msg)
      lines.push(msg)
    }
  }

  const header = lastCheckLine(now)

  if (mode === 'game') {
    let watchResult
    try {
      watchResult = await deps.deWatch()
    } catch (err) {
      watchResult = { code: 2, output: err && err.message ? err.message : String(err) }
    }

    const code = watchResult && typeof watchResult.code === 'number' ? watchResult.code : 2
    if (code !== 0) {
      checkOk = false
      const body = [
        'The automatic check of the game\'s published data files could not fetch the latest files from the official site.',
        'It will try again on the next scheduled run.',
        `Check time: ${utcStamp(now)}.`,
      ].join('\n')
      await tryPostAlert({
        key: 'game-check-failed',
        title: 'Game data check could not run',
        body,
      })
      const status = 'Game data check: FAILED'
      lines.push(status)
      await tryPostHeartbeat(`${header}\n${status}`)
    } else {
      const latest = await deps.readLatest()
      const alerts = alertsFromDeWatch(latest)
      for (const alert of alerts) {
        await tryPostAlert({
          key: alert.key,
          title: alert.title,
          body: alert.body,
        })
      }
      const addedCount = Array.isArray(latest && latest.addedItems) ? latest.addedItems.length : 0
      const removedCount = Array.isArray(latest && latest.removedItems) ? latest.removedItems.length : 0
      const shrunkCount = Array.isArray(latest && latest.shrunkLists) ? latest.shrunkLists.length : 0
      const status = addedCount === 0 && removedCount === 0 && shrunkCount === 0
        ? 'Game data check: ok, nothing changed'
        : `Game data check: ok, ${plural(addedCount, 'new item', 'new items')}, ${plural(removedCount, 'missing item', 'missing items')}`
      lines.push(status)
      const coverageLines = []
      let coverageResult = null
      if (!dryFlag && typeof deps.coverageReport === 'function') {
        try {
          const coverage = await deps.coverageReport()
          if (!coverage.ok) throw new Error(coverage.message || 'unknown reason')
          coverageResult = coverage
          coverageLines.push(...coverage.lines)
          if (coverage.firstRun === false && coverage.addedNames?.length > 0) {
            const count = coverage.addedNames.length
            const body = [
              `${count} new entries in the official game data are not shown by any screen of the app yet.`,
              ...coverage.addedLabels.slice(0, 20).map(name => `- ${name}`),
              ...(count > 20 ? [`And ${count - 20} more.`] : []),
              "This comes from the game's own published data files.",
            ].join('\n')
            await tryPostAlert({ key: 'unread-game-data', title: 'New game data the app does not show yet', body })
          }
        } catch (error) {
          coverageLines.push(`Coverage step: could not run (${error.message || String(error)})`)
        }
      }
      lines.push(...coverageLines)
      if (!dryFlag && typeof deps.writeNewItems === 'function') {
        const seen = new Set()
        const newItems = []
        const addName = raw => {
          const name = typeof raw === 'string' ? raw.trim() : ''
          if (!name || seen.has(name)) return
          seen.add(name)
          newItems.push(name)
        }
        if (Array.isArray(latest && latest.addedItems)) {
          for (const item of latest.addedItems) {
            if (item && !item.hidden) addName(item.name)
          }
        }
        if (coverageResult && coverageResult.ok && coverageResult.firstRun !== true && Array.isArray(coverageResult.addedLabels)) {
          for (const label of coverageResult.addedLabels) {
            addName(typeof label === 'string' ? label.replace(/^(?:Export\w+|Table):\s*/, '') : '')
          }
        }
        try {
          await deps.writeNewItems(newItems, formatNewItemsText(newItems, now))
        } catch (error) {
          const reason = error && error.message ? error.message : String(error)
          const msg = `New-items list: could not write (${reason})`
          log(msg)
          lines.push(msg)
        }
      }
      await tryPostHeartbeat([header, status, ...coverageLines].join('\n'))
    }
  } else {
    let ghAuth = null
    if (typeof deps.checkGhAuth === 'function') {
      try {
        ghAuth = await deps.checkGhAuth()
      } catch (err) {
        ghAuth = { ok: false, message: err && err.message ? err.message : String(err) }
      }
      if (!ghAuth.ok) {
        log(`GitHub sign-in check failed: ${ghAuth.message}`)
      }
    }

    let updateResult = null
    let threw = false
    let threwMessage = ''
    try {
      updateResult = await deps.wikiUpdate({ dry: dryFlag })
    } catch (err) {
      threw = true
      threwMessage = err && err.message ? err.message : String(err)
    }

    const refused = threw || !updateResult || updateResult.refused === true || updateResult.ok === false
    if (refused) {
      checkOk = false
      const countsLine = updateResult ? formatWikiCounts(updateResult.counts) : ''
      const rawReason = !threw && updateResult && typeof updateResult.reason === 'string' ? updateResult.reason.trim() : ''
      const reasonLine = rawReason && isPublicSafe(rawReason)
        ? `Reason: ${rawReason}`
        : GENERIC_REFUSAL_REASON
      const body = [
        'The automatic wiki update was refused.',
        countsLine,
        reasonLine,
        'The saved wiki was left as it was.',
        `Check time: ${utcStamp(now)}.`,
      ].filter(Boolean).join('\n')

      await tryPostAlert({
        key: 'wiki-update-refused',
        title: 'Wiki update was refused',
        body,
      })
      const status = 'Wiki update: REFUSED'
      lines.push(status)
      await tryPostHeartbeat(`${header}\n${status}`)
    } else {
      const counts = (updateResult && updateResult.counts) || {}
      const changed = Number.isFinite(counts.changed) ? counts.changed : 0
      const added = Number.isFinite(counts.added) ? counts.added : 0
      const lost = Number.isFinite(counts.lost) ? counts.lost : 0
      const statusLines = [`Wiki update: ok, ${changed} pages changed, ${added} added, ${lost} lost`]
      const appFilesChanged = Array.isArray(updateResult && updateResult.appFilesChanged) ? updateResult.appFilesChanged : []
      if (appFilesChanged.length > 0) {
        statusLines.push(`The app's built-in files changed (${appFilesChanged.length}) and need a new app build to be used.`)
      }
      const gapLines = Array.isArray(updateResult && updateResult.gapLines) ? updateResult.gapLines : []
      if (gapLines.length > 0) statusLines.push('New and missing from app:', ...gapLines.slice(0, 12))
      lines.push(...statusLines)
      await tryPostHeartbeat(`${header}\n${statusLines.join('\n')}`)
    }

    if (deps.root) {
      const parkedItems = Array.isArray(updateResult?.parkedQuotes) ? updateResult.parkedQuotes : []
      const ghPost = dryFlag
        ? 'not run (dry)'
        : (failed === 0 ? 'ok' : `FAILED (${postErrors.join('; ')})`)
      await writeStatusFile(deps.root, {
        now: now || new Date(),
        ok: !refused,
        refused,
        dry: dryFlag,
        swapped: Boolean(updateResult?.swapped),
        counts: updateResult?.counts || null,
        reason: refused ? (threw ? threwMessage : (updateResult?.reason || 'Update refused')) : '',
        parkedCount: parkedItems.length,
        parkedItems,
        heldItems: Array.isArray(updateResult?.heldItems) ? updateResult.heldItems : [],
        gapLines: Array.isArray(updateResult?.gapLines) ? updateResult.gapLines : [],
        ghAuth: ghAuth || updateResult?.ghAuth || null,
        ghPost,
      }).catch(err => log(`Could not write STATUS.txt: ${err.message}`))
    }
  }

  return {
    ok: mode === 'wiki' ? checkOk : (checkOk && failed === 0),
    posted,
    failed,
    lines,
  }
}

// --- command line wiring ---------------------------------------------------

function repoFromGitUrl(url) {
  const match = String(url || '').trim().match(/github\.com[:/]+([^/]+)\/(.+?)(?:\.git)?\/?$/)
  return match ? `${match[1]}/${match[2]}` : ''
}

function resolveRepo(root) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['config', '--get', 'remote.origin.url'], { cwd: root })
    let stdout = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.on('error', err => reject(new Error(`Could not run git: ${err.message}`)))
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error('Could not read the GitHub repository from git config (remote.origin.url).'))
        return
      }
      const repo = repoFromGitUrl(stdout)
      if (!repo) {
        reject(new Error('The git remote origin URL is not a GitHub repository URL.'))
        return
      }
      resolve(repo)
    })
  })
}

function makeGhRun(root) {
  let repoPromise = null
  return async function run(args) {
    if (!repoPromise) repoPromise = resolveRepo(root)
    const repo = await repoPromise
    return new Promise((resolve, reject) => {
      const child = spawn('gh', [...args, '--repo', repo], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { child.kill('SIGKILL') } catch { /* ignore */ }
        reject(new Error(`The gh command timed out after ${GH_TIMEOUT_MS} ms.`))
      }, GH_TIMEOUT_MS)
      child.stdout.on('data', chunk => { stdout += chunk })
      child.stderr.on('data', chunk => { stderr += chunk })
      child.on('error', err => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(new Error(`Could not start the gh program: ${err.message}`))
      })
      child.on('close', code => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ code, stdout, stderr })
      })
    })
  }
}

function runDeWatchProcess(appDir, dry) {
  return new Promise(resolve => {
    const args = ['scripts/de-watch.mjs']
    if (dry) args.push('--dry')
    const child = spawn(process.execPath, args, { cwd: appDir, stdio: ['ignore', 'pipe', 'pipe'] })  // full path: a timer's PATH may not find node
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    child.on('error', err => resolve({ code: 2, output: err && err.message ? err.message : String(err) }))
    child.on('close', code => resolve({ code: typeof code === 'number' ? code : 2, output }))
  })
}

function parseCliArgs(argv) {
  let mode = null
  let dry = false
  for (const arg of argv) {
    if (arg === '--dry') {
      dry = true
    } else if (!mode && (arg === 'game' || arg === 'wiki')) {
      mode = arg
    } else {
      throw new Error(`Usage: node scripts/watch-run.mjs game|wiki [--dry]`)
    }
  }
  if (!mode) {
    throw new Error('Usage: node scripts/watch-run.mjs game|wiki [--dry]')
  }
  return { mode, dry }
}

async function main() {
  const { mode, dry } = parseCliArgs(process.argv.slice(2))
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const appDir = path.resolve(scriptDir, '..')
  const root = path.resolve(appDir, '..', '..')
  const latestPath = path.join(root, 'wiki_xml_export', 'update-home', 'de-watch', 'latest.json')
  const newItemsPath = path.join(root, 'wiki_xml_export', 'update-home', 'game-coverage', 'new-items.txt')
  const run = makeGhRun(root)

  const deps = {
    root,
    checkGhAuth: () => checkGhAuthStatus({ cwd: appDir }),
    deWatch: () => runDeWatchProcess(appDir, dry),
    coverageReport: () => runCoverageReport({
      root, exportPath: path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data/export/combined_export_cache.json'),
      notItemsPath: path.join(appDir, 'src-tauri/data/assets/data/placeholder-exceptions.json'),
      outDir: path.join(root, 'wiki_xml_export/update-home/game-coverage'),
      computeShown: async () => {
        const { loadRealHarness } = await import('../scripts/lib/real-data-harness.mjs')
        const { parseInventory } = await import('../src/lib/inventoryParser.js')
        const { baseAppearanceSet, isCosmeticCustomsEntry } = await import('../src/lib/cosmeticType.js')
        const harness = await loadRealHarness({ locale: 'en', dataDir: process.env.PREVIEW_DATA_DIR || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data') })
        const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
        const shownKeys = new Set()
        const shownNames = new Set()
        const baseAppearance = baseAppearanceSet(harness.exportsBundle)
        for (const rows of Object.values(parsed)) {
          if (!Array.isArray(rows)) continue
          for (const item of rows) {
            const name = item?.unique_name || item?.uniqueName
            if (typeof name === 'string') shownKeys.add(name.replaceAll('/StoreItems/', '/').toLowerCase())
            if (typeof item?.name === 'string' && item.name) shownNames.add(item.name.toLowerCase())
          }
        }
        for (const [uniqueName, entry] of Object.entries(harness.exportsBundle.ExportCustoms || {})) {
          if (isCosmeticCustomsEntry(uniqueName) && entry?.name && !baseAppearance.has(uniqueName.replaceAll('/StoreItems/', '/'))) {
            shownKeys.add(uniqueName.replaceAll('/StoreItems/', '/').toLowerCase())
          }
        }
        return { shownKeys, shownNames, baseAppearance }
      },
    }),
    readLatest: () => {
      try {
        return JSON.parse(fs.readFileSync(latestPath, 'utf8'))
      } catch {
        return null
      }
    },
    writeNewItems: (names, text) => {
      fs.mkdirSync(path.dirname(newItemsPath), { recursive: true })
      fs.writeFileSync(newItemsPath, typeof text === 'string' ? text : formatNewItemsText(names), 'utf8')
    },
    wikiUpdate: async options => {
      const { runUpdate } = await import('./wiki-update.mjs')
      return runUpdate(options)
    },
    postAlert: args => ghPostAlert({ ...args, run }),
    postHeartbeat: args => ghPostHeartbeat({ ...args, run }),
    log: line => console.error(line),
  }

  const result = await runWatchRun({ mode, deps, dry })
  for (const line of result.lines) {
    console.log(line)
  }
  process.exitCode = result.ok ? 0 : 1
  // The hourly game check also watches the wiki update: it keeps running if the wiki timer stops.
  if (mode === 'game' && !dry) {
    try {
      const dog = await runWatchdog({ root })
      for (const note of dog.notes) console.log(`Watchdog: ${note}`)
    } catch (error) {
      console.error(`Watchdog could not run: ${error.message}`)
    }
  }
  try {
    buildDailyRecord()
    console.log('Daily record written')
  } catch (error) {
    console.error(`Daily record could not be written: ${error.message}`)
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  main().catch(err => {
    console.error(err && err.message ? err.message : String(err))
    process.exitCode = 1
  })
}

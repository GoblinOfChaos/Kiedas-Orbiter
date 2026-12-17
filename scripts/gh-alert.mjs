// GitHub issue alerter for the wiki watcher.
//
// Posts alerts and a daily "still alive" note to GitHub issues. This module
// never talks to GitHub itself: every call to the `gh` program goes through an
// injected `run(args)` function that returns { code, stdout, stderr }, so tests
// can use a fake. The public GitHub page must hold plain facts only, so every
// title and body is checked with assertPublicSafe before anything is sent.
//
// Usage:
//   node scripts/gh-alert.mjs de-watch [--latest PATH] [--dry]
//   node scripts/gh-alert.mjs heartbeat --text "..." [--dry]
//   node scripts/gh-alert.mjs test

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HEARTBEAT_KEY = 'heartbeat'
const HEARTBEAT_TITLE = 'Watcher status'
const HEARTBEAT_LABEL = 'wiki-watch-status'
const DEFAULT_LABELS = ['wiki-watch']

// Things that must never appear in anything we send to the public issue page:
// local paths, e-mail handles, token shapes, secret words and the names of
// helper tools or models.
const FORBIDDEN = [
  { re: /\/home\//, why: 'a local home path' },
  { re: /\/tmp\//, why: 'a local temp path' },
  { re: /C:\\/, why: 'a Windows path' },
  { re: /@[A-Za-z]/, why: 'an @handle' },
  { re: /ghp_/i, why: 'a token' },
  { re: /gho_/i, why: 'a token' },
  { re: /github_pat_/i, why: 'a token' },
  { re: /token/i, why: 'a secret word' },
  { re: /password/i, why: 'a secret word' },
  { re: /Codex/, why: 'a helper name' },
  { re: /Claude/, why: 'a helper name' },
  { re: /Mistral/, why: 'a helper name' },
  { re: /Gemini/, why: 'a helper name' },
  { re: /Antigravity/, why: 'a helper name' },
]

export function assertPublicSafe(text) {
  const value = String(text ?? '')
  for (const rule of FORBIDDEN) {
    if (rule.re.test(value)) {
      throw new Error(`Text is not public-safe: it contains ${rule.why}.`)
    }
  }
}

export function markerFor(key) {
  return `<!-- wiki-watch:${key} -->`
}

// `ExportWarframes_en.json::ExportWarframes` -> `Warframes`
export function plainListName(list) {
  const tail = String(list || '').split('::').pop() || ''
  return tail.replace(/^Export/, '')
}

async function runChecked(run, args) {
  const res = await run(args)
  if (!res || typeof res.code !== 'number') {
    throw new Error('The gh runner did not report an exit code.')
  }
  if (res.code !== 0) {
    const errText = String(res.stderr || res.stdout || '').trim()
    const cmd = ['gh', ...args].join(' ')
    throw new Error(`The command "${cmd}" failed with exit code ${res.code}. ${errText}`.trim())
  }
  return res
}

async function listOpenIssues(run, key) {
  // List by label and match the hidden line ourselves: GitHub's word search handles the marker text badly.
  const res = await runChecked(run, [
    'issue', 'list', '--state', 'open',
    '--label', key === HEARTBEAT_KEY ? HEARTBEAT_LABEL : DEFAULT_LABELS[0],
    '--json', 'number,body', '--limit', '200',
  ])
  const text = String(res.stdout || '').trim()
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    throw new Error('The gh issue list output was not the expected JSON list.')
  }
}

function parseIssueNumber(stdout) {
  const match = String(stdout || '').match(/issues\/(\d+)/)
  return match ? Number(match[1]) : undefined
}

function findMarked(issues, marker) {
  return issues.find(issue => issue && typeof issue.body === 'string' && issue.body.includes(marker))
}

export async function postAlert({ run, key, title, body, labels, dry }) {
  if (typeof run !== 'function') throw new Error('postAlert needs a run function.')
  assertPublicSafe(title)
  assertPublicSafe(body)
  const useLabels = Array.isArray(labels) && labels.length > 0 ? labels : DEFAULT_LABELS
  const marker = markerFor(key)

  if (dry) return { action: 'dry' }

  const existing = await listOpenIssues(run, key)
  const found = findMarked(existing, marker)
  if (found) {
    // Update only by comment. Never close, edit or delete the standing issue.
    await runChecked(run, ['issue', 'comment', String(found.number), '--body', body])
    return { action: 'commented', number: found.number }
  }
  const createArgs = ['issue', 'create', '--title', title, '--body', `${body}\n\n${marker}`]
  for (const label of useLabels) createArgs.push('--label', label)
  const res = await runChecked(run, createArgs)
  return { action: 'created', number: parseIssueNumber(res.stdout) }
}

export async function postHeartbeat({ run, text, dry }) {
  if (typeof run !== 'function') throw new Error('postHeartbeat needs a run function.')
  assertPublicSafe(text)
  const full = `${text}\n\n${markerFor(HEARTBEAT_KEY)}`
  if (dry) return { action: 'dry' }

  const existing = await listOpenIssues(run, HEARTBEAT_KEY)
  const found = findMarked(existing, markerFor(HEARTBEAT_KEY))
  if (found) {
    await runChecked(run, ['issue', 'edit', String(found.number), '--body', full])
    return { action: 'edited', number: found.number }
  }
  const res = await runChecked(run, [
    'issue', 'create', '--title', HEARTBEAT_TITLE, '--body', full, '--label', HEARTBEAT_LABEL,
  ])
  return { action: 'created', number: parseIssueNumber(res.stdout) }
}

export function alertsFromDeWatch(latest) {
  const out = []
  const checkedAt = latest && latest.checkedAt !== undefined && latest.checkedAt !== null
    ? String(latest.checkedAt)
    : ''
  const when = checkedAt ? `Check time: ${checkedAt}.` : ''
  const source = "This comes from the game's own published data files."

  for (const item of (latest && latest.addedItems) || []) {
    const list = plainListName(item.list)
    const hidden = item.hidden
      ? "It is hidden in the game's codex."
      : "It is not hidden in the game's codex."
    out.push({
      key: `new-item:${item.uniqueName}`,
      title: `New item in the game data: ${item.name}`,
      body: [
        `A new item called "${item.name}" was found in the game data list ${list}.`,
        hidden,
        when,
        source,
      ].filter(Boolean).join('\n'),
    })
  }

  for (const item of (latest && latest.removedItems) || []) {
    const list = plainListName(item.list)
    out.push({
      key: `missing-item:${item.uniqueName}`,
      title: `Item missing from the game data: ${item.name}`,
      body: [
        `The item "${item.name}" is no longer in the game data list ${list}.`,
        when,
        source,
      ].filter(Boolean).join('\n'),
    })
  }

  for (const shrunk of (latest && latest.shrunkLists) || []) {
    const name = plainListName(shrunk.list)
    const before = Number(shrunk.before)
    const after = Number(shrunk.after)
    const fewer = Number.isFinite(before) && Number.isFinite(after) ? ` (${before - after} fewer)` : ''
    out.push({
      key: `shrunk-list:${name}`,
      title: `Game data list got smaller: ${name}`,
      body: [
        `The game data list ${name} got smaller: it had ${shrunk.before} entries and now has ${shrunk.after} entries${fewer}.`,
        when,
        source,
      ].filter(Boolean).join('\n'),
    })
  }

  if (out.length > 10) {
    const leftOut = out.length - 10
    return out.slice(0, 10).concat([{
      key: `more-items:${checkedAt}`,
      title: 'More changes in the game data',
      body: `${leftOut} more changes were found but are not listed here.${when ? ' ' + when : ''} ${source}`.trim(),
    }])
  }
  return out
}

function lastCheckLine() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `Last check: ${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())} UTC`
}

function makeRealRun(cwd) {
  return function run(args) {
    return new Promise((resolve, reject) => {
      const child = spawn('gh', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { child.kill('SIGKILL') } catch { /* ignore */ }
        reject(new Error('The gh command timed out after 30000 ms.'))
      }, 30000)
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

function repoFromGitUrl(url) {
  const match = String(url || '').trim().match(/github\.com[:/]+([^/]+)\/(.+?)(?:\.git)?\/?$/)
  return match ? `${match[1]}/${match[2]}` : ''
}

async function resolveRepo(root) {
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

function parseArgs(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--latest') {
      flags.latest = argv[++i]
    } else if (argv[i] === '--text') {
      flags.text = argv[++i]
    } else if (argv[i] === '--dry') {
      flags.dry = true
    }
  }
  return flags
}

async function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const appDir = path.resolve(scriptDir, '..')
  const root = path.resolve(appDir, '..', '..')
  const argv = process.argv.slice(2)
  const command = argv[0]
  const flags = parseArgs(argv.slice(1))

  if (command === 'de-watch') {
    const latestPath = path.resolve(root, flags.latest || 'wiki_xml_export/update-home/de-watch/latest.json')
    let latest
    try {
      latest = JSON.parse(fs.readFileSync(latestPath, 'utf8'))
    } catch (err) {
      throw new Error(`Could not read the watcher results file: ${err.message}`)
    }
    const alerts = alertsFromDeWatch(latest)
    if (alerts.length === 0) {
      console.log('No changes to report.')
      return
    }
    const repo = await resolveRepo(root)
    const run = args => makeRealRun(root)([...args, '--repo', repo])
    for (const alert of alerts) {
      const res = await postAlert({ run, key: alert.key, title: alert.title, body: alert.body, dry: flags.dry })
      console.log(`Alert ${alert.key}: ${res.action}${res.number ? ` (#${res.number})` : ''}`)
    }
    return
  }

  if (command === 'heartbeat') {
    const given = flags.text || ''
    const text = /^Last check:/.test(given.trim()) ? given : `${lastCheckLine()}\n${given}`.trim()
    const repo = await resolveRepo(root)
    const run = args => makeRealRun(root)([...args, '--repo', repo])
    const res = await postHeartbeat({ run, text, dry: flags.dry })
    console.log(`Heartbeat: ${res.action}${res.number ? ` (#${res.number})` : ''}`)
    return
  }

  if (command === 'test') {
    const repo = await resolveRepo(root)
    const run = args => makeRealRun(root)([...args, '--repo', repo])
    const res = await postAlert({
      run,
      key: 'test-alert',
      title: 'Test alert - please ignore',
      body: 'This is a test of the alert path. It is closed straight away.',
    })
    if (res.number) {
      await runChecked(run, ['issue', 'close', String(res.number)])
      console.log(`Test alert posted and closed (#${res.number}).`)
    } else {
      console.log(`Test alert posted (${res.action}) but no issue number was returned, so it was not closed.`)
    }
    return
  }

  throw new Error('Unknown command. Use "de-watch", "heartbeat" or "test".')
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) {
  main().then(
    () => { process.exitCode = 0 },
    err => {
      console.error(err && err.message ? err.message : String(err))
      process.exitCode = 2
    },
  )
}

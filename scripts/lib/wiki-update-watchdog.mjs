#!/usr/bin/env node
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseLastGoodIso, readStatusLines, statusFilePath } from './wiki-status.mjs'

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000

export function extractNodePathFromService(serviceText) {
  for (const line of String(serviceText || '').split(/\r?\n/)) {
    const match = line.match(/^\s*ExecStart\s*=\s*(.+)$/)
    if (!match) continue
    const tokens = match[1].trim().split(/\s+/)
    for (const token of tokens) {
      if (token === '/usr/bin/nice' || token === 'nice' || token === '-n' || /^\d+$/.test(token)) continue
      if (token.startsWith('/')) return token
      break
    }
  }
  return null
}

export async function runWatchdog({
  root,
  timerFile = path.join(os.homedir(), '.config', 'systemd', 'user', 'kiedas-watch-wiki.timer'),
  serviceFile = path.join(os.homedir(), '.config', 'systemd', 'user', 'kiedas-watch-wiki.service'),
  now = () => new Date(),
  existsSync = fs.existsSync,
} = {}) {
  const statusPath = statusFilePath(root)
  const fields = readStatusLines(statusPath)
  const nowDate = now()
  const nowMs = nowDate.getTime()
  const notes = []
  let staleDays = 0
  let missingProgramPath = null

  const lastGood = parseLastGoodIso(fields['Last good update'])
  if (!lastGood) {
    notes.push('no good update recorded yet')
  } else {
    const ageMs = nowMs - lastGood.getTime()
    if (ageMs > TWO_DAYS_MS) {
      staleDays = Math.floor(ageMs / (24 * 60 * 60 * 1000))
      notes.push(`no good update for ${staleDays} days`)
    }
  }

  if (timerFile && existsSync(timerFile)) {
    const timerText = fs.readFileSync(timerFile, 'utf8')
    if (!/^\s*Persistent\s*=\s*true\b/m.test(timerText)) {
      notes.push('timer file is missing Persistent=true')
    }
  }

  if (serviceFile && existsSync(serviceFile)) {
    const serviceText = fs.readFileSync(serviceFile, 'utf8')
    const nodePath = extractNodePathFromService(serviceText)
    if (nodePath && !existsSync(nodePath)) {
      missingProgramPath = nodePath
      notes.push(`program path in timer service does not exist (${nodePath})`)
    }
  }

  if (notes.length > 0) {
    let existingText = existsSync(statusPath) ? fs.readFileSync(statusPath, 'utf8') : ''
    const filtered = existingText
      .split(/\r?\n/)
      .filter(line => line.trim() && !line.startsWith('Watchdog:'))
    for (const note of notes) filtered.push(`Watchdog: ${note}`)
    await fsp.mkdir(path.dirname(statusPath), { recursive: true })
    const tmp = `${statusPath}.tmp-${process.pid}-${Date.now()}`
    await fsp.writeFile(tmp, `${filtered.join('\n')}\n`, 'utf8')
    await fsp.rename(tmp, statusPath)
  }

  return { ok: notes.length === 0, staleDays, missingProgramPath, notes, statusPath }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  const args = process.argv.slice(2)
  let root = process.env.WIKI_ROOT
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--root' && args[i + 1]) root = args[++i]
  }
  if (!root) {
    const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
    root = path.resolve(appDir, '..', '..')
  }
  runWatchdog({ root }).then(res => {
    for (const n of res.notes) console.log(`Watchdog: ${n}`)
    process.exitCode = res.ok ? 0 : 1
  })
}

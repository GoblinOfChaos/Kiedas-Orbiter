import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

function pad(value) {
  return String(value).padStart(2, '0')
}

export function utcStamp(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

export function statusFilePath(root) {
  return path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt')
}

export function readStatusLines(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {}
  try {
    const text = fs.readFileSync(filePath, 'utf8')
    const map = {}
    for (const line of text.split(/\r?\n/)) {
      const idx = line.indexOf(':')
      if (idx > 0) {
        const key = line.slice(0, idx).trim()
        const val = line.slice(idx + 1).trim()
        map[key] = val
      }
    }
    return map
  } catch {
    return {}
  }
}

export function parseLastGoodIso(value) {
  if (!value) return null
  const match = String(value).match(/\(([^)]+)\)\s*$/)
  const candidate = match ? match[1] : String(value).trim()
  const ms = Date.parse(candidate)
  return Number.isFinite(ms) ? new Date(ms) : null
}

export function checkGhAuthStatus({ cwd, timeoutMs = 15000 } = {}) {
  return new Promise(resolve => {
    let settled = false
    const finish = res => {
      if (settled) return
      settled = true
      resolve(res)
    }
    let child
    try {
      child = spawn('gh', ['auth', 'status'], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      finish({ ok: false, message: `Could not start gh: ${err.message}` })
      return
    }
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      finish({ ok: false, message: `gh auth status timed out after ${timeoutMs} ms` })
    }, timeoutMs)
    child.stdout?.on('data', c => { out += c.toString() })
    child.stderr?.on('data', c => { err += c.toString() })
    child.on('error', e => {
      clearTimeout(timer)
      finish({ ok: false, message: `Could not run gh auth status: ${e.message}` })
    })
    child.on('close', code => {
      clearTimeout(timer)
      const msg = (err || out).trim().split(/\r?\n/).slice(0, 3).join(' | ')
      if (code === 0) finish({ ok: true, message: msg || 'Signed in' })
      else finish({ ok: false, message: msg || `gh auth status exited with code ${code}` })
    })
  })
}

export function memoryPeakMb() {
  try {
    const rssKb = process.resourceUsage().maxRSS
    if (Number.isFinite(rssKb) && rssKb > 0) return Math.round(rssKb / 1024)
  } catch {
    // ignore
  }
  return null
}

export async function writeStatusFile(root, info = {}) {
  const filePath = statusFilePath(root)
  const prev = readStatusLines(filePath)
  const nowDate = info.now instanceof Date ? info.now : new Date(info.now || Date.now())
  const nowLine = `${utcStamp(nowDate)} (${nowDate.toISOString()})`

  const isGoodUpdate = info.ok === true && info.refused !== true && info.dry !== true
  const lastGood = isGoodUpdate
    ? nowLine
    : (info.lastGoodUpdate || prev['Last good update'] || 'none yet')

  let resultLabel = 'REFUSED'
  if (info.dry) resultLabel = info.ok ? 'DRY RUN (ok)' : 'DRY RUN (failed)'
  else if (info.ok && !info.refused) {
    if (info.parkedCount > 0) resultLabel = 'OK (with parked quotes)'
    else if (info.swapped === false) resultLabel = 'OK (nothing changed)'
    else resultLabel = 'OK'
  }

  const counts = info.counts
  let whatChanged = info.whatChanged || 'none'
  if (!info.whatChanged && counts && typeof counts === 'object') {
    whatChanged = `${counts.changed ?? 0} pages changed, ${counts.added ?? 0} added, ${counts.lost ?? 0} lost`
  }

  const parkedCount = Number.isFinite(info.parkedCount) ? info.parkedCount : 0
  const ghAuthText = info.ghAuth
    ? (info.ghAuth.ok ? 'ok' : `FAILED (${info.ghAuth.message || 'not signed in'})`)
    : (prev['GitHub sign-in check'] || 'not checked')
  const ghPostText = info.ghPost || prev['GitHub post'] || 'not run'
  const memMb = memoryPeakMb()

  const lines = [
    `Last run: ${nowLine}`,
    `Last good update: ${lastGood}`,
    `Result: ${resultLabel}`,
    `What changed: ${whatChanged}`,
    `Parked quotes (needs re-read): ${parkedCount}`,
    `Refusal reason: ${info.refused && info.reason ? info.reason : 'none'}`,
    `GitHub sign-in check: ${ghAuthText}`,
    `GitHub post: ${ghPostText}`,
    `Program path: ${info.programPath || process.execPath}`,
  ]
  if (memMb !== null) lines.push(`Memory peak: ${memMb} MB`)
  if (Array.isArray(info.heldItems) && info.heldItems.length > 0) {
    for (const item of info.heldItems) {
      lines.push(`Held item: ${item}`)
    }
  }
  if (Array.isArray(info.parkedItems) && info.parkedItems.length > 0) {
    lines.push('Parked quote details (up to 10):')
    for (const item of info.parkedItems.slice(0, 10)) {
      lines.push(`  - ${item.key} (${item.page}): ${item.reason || 'quote not found'}`)
    }
  }
  if (Array.isArray(info.gapLines) && info.gapLines.length > 0) {
    lines.push('New and missing from app')
    for (const line of info.gapLines) {
      lines.push(line)
    }
  }
  if (Array.isArray(info.watchdogNotes) && info.watchdogNotes.length > 0) {
    for (const note of info.watchdogNotes) {
      lines.push(`Watchdog: ${note}`)
    }
  }

  await fsp.mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`
  await fsp.writeFile(tmp, `${lines.join('\n')}\n`, 'utf8')
  await fsp.rename(tmp, filePath)
  return filePath
}

// TASK-271 / backlog TASK-257: judge the way-to-get panel text captured by the
// headless on-screen check (scripts/headless/real-app-check.mjs, `find-acq`).
// The panel text is one line with " | " between parts. This module decides
// whether the panel actually shows a real acquisition sentence, without the app.

import fs from 'node:fs'

const MARKER = 'AVAILABLE SOURCE'
const SENTINELS = ['SEARCH WARFRAME WIKI', 'VIEW ON WARFRAME WIKI', 'REPORT SOURCE INFORMATION']
const HARD_FAILS = ['NO ACQUISITION BUTTON', 'NO SEARCH BOX', 'PANEL TEXT NOT FOUND']
const PLACEHOLDER_RE = /^(?:not (?:yet )?researched|unresearched|source unknown|no way-to-get(?: line)?)\.?$/i

function partsOf(panelText) {
  return String(panelText)
    .split(/\s*\|\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
}

function isRealLine(line) {
  if (/has not been researched yet/i.test(line)) return false
  if (PLACEHOLDER_RE.test(line.trim()) || /: (?:not (?:yet )?researched|unresearched|source unknown)\.?$/i.test(line)) return false
  if (/%/.test(line)) return true
  return line.split(/\s+/).length >= 3
}

function realLinesBetween(parts, start) {
  const out = []
  for (let i = start; i < parts.length; i++) {
    if (SENTINELS.includes(parts[i])) break
    if (isRealLine(parts[i])) out.push(parts[i])
  }
  return out
}

export function judgePanelText(panelText) {
  const text = String(panelText == null ? '' : panelText).trim()
  if (HARD_FAILS.includes(text)) {
    return { ok: false, reason: 'panel not shown: ' + text, lines: [] }
  }
  if (!text) {
    return { ok: false, reason: 'panel text empty', lines: [] }
  }
  const parts = partsOf(text)
  // A vaulted relic honestly has no way to get it right now; that is a true answer, not a gap.
  if (parts.some((p) => /^0 sources$/i.test(p)) && parts.some((p) => /is vaulted and has no active acquisition source/i.test(p))) {
    return { ok: true, reason: 'vaulted (honest answer: no active source)', lines: [] }
  }
  if (parts.some((p) => /^0 sources$/i.test(p))) {
    return { ok: false, reason: 'panel says 0 sources', lines: [] }
  }
  let start = parts.indexOf(MARKER)
  if (start === -1) {
    const idx = parts.findIndex((p) => /^\d+ sources?$/i.test(p))
    if (idx === -1) {
      return { ok: false, reason: 'no source line (no AVAILABLE SOURCE / N sources marker)', lines: [] }
    }
    start = idx
  }
  const lines = realLinesBetween(parts, start + 1)
  if (lines.length === 0) {
    return { ok: false, reason: 'no real sentence after the source marker (label only or placeholder)', lines: parts.slice(start + 1, start + 4) }
  }
  return { ok: true, reason: 'found ' + lines.length + ' real source line(s)', lines }
}

export function readNamesFile(path) {
  const seen = new Set()
  const names = []
  const raw = fs.readFileSync(path, 'utf8')
  for (const rawLine of raw.split(/\r?\n/)) {
    const name = rawLine.trim()
    if (!name || name.startsWith('#')) continue
    if (seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

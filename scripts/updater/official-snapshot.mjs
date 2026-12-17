// Saves a complete copy of every file the official data index lists.
// No fixed list of file names: whatever the index names is taken, so new
// kinds of game content are never skipped. All or nothing: a sample folder
// only appears once every file downloaded and read as JSON.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

export const INDEX_URL = 'https://origin.warframe.com/PublicExport/index_en.txt.lzma'
export const CONTENT_BASE = 'https://content.warframe.com/PublicExport/Manifest'

export async function download(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return Buffer.from(await response.arrayBuffer())
}

// The live official index, unpacked (it is published lzma-packed).
export async function fetchLiveIndexText() {
  const dir = await mkdtemp(join(tmpdir(), 'official-index-'))
  try {
    const file = join(dir, 'index.lzma')
    await writeFile(file, await download(INDEX_URL))
    return (await promisify(execFile)('xz', ['--format=lzma', '-dc', file], { maxBuffer: 4 * 1024 * 1024 })).stdout
  } finally { await rm(dir, { recursive: true, force: true }) }
}

// Moved unchanged from scripts/de-export/de-export.mjs (it imports it from here).
export function parseIndex(text, locale = 'en') {
  const entries = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf('!')
    if (separator <= 0) continue
    const logicalName = line.slice(0, separator)
    const suffix = line.slice(separator + 1)
    const match = logicalName.match(new RegExp(`^(Export[^_]+)_${locale}\\.json$`))
    if (match) entries[match[1]] = { logicalName, suffix, line }
    if (logicalName === 'ExportManifest.json') entries.ExportManifest = { logicalName, suffix, line }
  }
  return entries
}

// Every index line, in order, whatever its name.
export function listIndex(text) {
  const out = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf('!')
    if (separator <= 0) continue
    const logicalName = line.slice(0, separator)
    const m = logicalName.match(/^(.+?)(?:_([A-Za-z-]+))?\.json$/)
    if (!m) continue
    out.push({ fileName: line, category: m[1], locale: m[2] || '', hash: line.slice(separator + 1) })
  }
  return out
}

const safeName = (entry) => entry.fileName.slice(0, entry.fileName.indexOf('!')).replace(/[^A-Za-z0-9._-]/g, '_')

export async function takeSnapshot({ outDir, indexText, fetchBytes, takenAt, extra = {} }) {
  const entries = listIndex(indexText)
  if (!entries.length) throw new Error('official index lists no files')
  const partial = `${outDir}.partial`
  await rm(partial, { recursive: true, force: true })
  await mkdir(partial, { recursive: true })
  try {
    const files = []
    for (const entry of entries) {
      const url = `${CONTENT_BASE}/${entry.fileName.replace('!', '%21')}`
      const bytes = Buffer.from(await fetchBytes(url))
      try { JSON.parse(bytes.toString('utf8').replace(/[\u0000-\u001f]/g, ' ')) } catch {
        throw new Error(`${entry.fileName}: answer is not JSON`)
      }
      await writeFile(join(partial, safeName(entry)), bytes)
      files.push({ ...entry, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length })
    }
    await writeFile(join(partial, 'index.txt'), indexText)
    const snapshot = { takenAt, ...extra, files }
    await writeFile(join(partial, 'snapshot.json'), JSON.stringify(snapshot, null, 1))
    await rm(outDir, { recursive: true, force: true })
    await rename(partial, outDir)
    return snapshot
  } catch (error) {
    await rm(partial, { recursive: true, force: true })
    throw error
  }
}

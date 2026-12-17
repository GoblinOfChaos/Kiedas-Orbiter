#!/usr/bin/env node
// Rebuilds the saved sigils acquisition file from the wiki's sigil module data
// and the Sigils page (both already downloaded by the wiki updater).
//
// Env:
//   WIKI_ROOT  root folder that holds wiki_xml_export and wiki_store (required)
//   OUT_DIR    output folder (default: src-tauri/data/assets/data under the current folder)

import fs from 'node:fs'
import path from 'node:path'

const MIN_SIGILS = 250

function fail(message) {
  console.log(message)
  process.exit(1)
}

// Turns a wiki heading into plain text: [[Target|Label]] becomes Label,
// [[Page]] becomes Page, underscores become spaces, spaces collapse, trimmed.
function cleanHeading(text) {
  let t = String(text)
  t = t.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1')
  t = t.replace(/\[\[([^\]]*)\]\]/g, '$1')
  t = t.replace(/_/g, ' ')
  t = t.replace(/\s+/g, ' ').trim()
  return t
}

// Reads the Sigils page and maps each SigilBox name to the cleaned text of the
// nearest heading above its block.
function parseSigilsPage(text) {
  const headingByBoxName = new Map()
  let currentHeading = ''
  let inBox = false
  let boxName = null
  for (const line of String(text).split(/\r?\n/)) {
    const headingMatch = line.match(/^(=+)\s*(.*?)\s*\1\s*$/)
    if (headingMatch) {
      currentHeading = cleanHeading(headingMatch[2])
      inBox = false
      continue
    }
    if (!inBox && /\{\{\s*SigilBox\b/.test(line)) {
      inBox = true
      boxName = null
      continue
    }
    if (inBox) {
      const nameMatch = line.match(/^\|\s*name\s*=\s*(.*)$/)
      if (nameMatch) boxName = nameMatch[1].trim()
      if (/^\}\}\s*$/.test(line)) {
        inBox = false
        if (boxName) headingByBoxName.set(boxName, currentHeading)
      }
    }
  }
  return headingByBoxName
}

const wikiRoot = process.env.WIKI_ROOT
if (!wikiRoot) {
  fail('No wiki folder was given: set WIKI_ROOT to the folder that holds the wiki data.')
}

const sigilDataFile = path.join(wikiRoot, 'wiki_xml_export', 'module-json', 'Module_Sigils_data.json')
let sigilData = null
try {
  const parsed = JSON.parse(fs.readFileSync(sigilDataFile, 'utf8'))
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) sigilData = parsed
} catch {
  sigilData = null
}
if (!sigilData) {
  fail('The wiki sigil data page is missing or not valid JSON, so nothing was written.')
}

const wikiKeys = new Set(Object.keys(sigilData))

// The Sigils page is optional: without it the heading fallback is skipped.
let headingByBoxName = null
try {
  const pagesFile = path.join(wikiRoot, 'wiki_store', 'pages.jsonl')
  let sigilsPageText = null
  if (fs.existsSync(pagesFile)) {
    const lines = fs.readFileSync(pagesFile, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      if (!line.trim()) continue
      let page
      try { page = JSON.parse(line) } catch { continue }
      if (!page || page.title !== 'Sigils') continue
      sigilsPageText = typeof page.text === 'string' ? page.text : (typeof page.wikitext === 'string' ? page.wikitext : null)
      if (sigilsPageText !== null) break
    }
  }
  if (sigilsPageText !== null) {
    headingByBoxName = parseSigilsPage(sigilsPageText)
  }
} catch {
  headingByBoxName = null
}

const currentFile = path.join(process.env.OUT_DIR || path.join(process.cwd(), 'src-tauri', 'data', 'assets', 'data'), 'wiki-sigils-acquisition.json')
let currentData = {}
try {
  const parsed = JSON.parse(fs.readFileSync(currentFile, 'utf8'))
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) currentData = parsed
} catch {
  currentData = {}
}

const out = {}
const uncategorized = []
let added = 0
let changed = 0

for (const [key, entry] of Object.entries(sigilData)) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
  if (typeof entry.Name !== 'string' || !entry.Name.trim()) continue

  let category = ''
  const link = typeof entry.Link === 'string' ? entry.Link : ''
  const hash = link.indexOf('#')
  if (hash !== -1) {
    // The wiki sometimes writes a doubled mark ("Sigils##Arbiters of Hexis"): drop any extra leading marks.
    const tag = link.slice(hash + 1).replace(/_/g, ' ').replace(/^[#\s]+/, '').trim()
    if (tag) category = tag
  }
  if (!category && headingByBoxName) {
    const heading = headingByBoxName.has(key) ? headingByBoxName.get(key) : headingByBoxName.get(entry.Name)
    if (typeof heading === 'string' && heading) category = heading
  }
  const current = currentData[key]
  if (!category) {
    category = typeof current === 'string' && current.trim() ? current : 'Uncategorized'
    if (category === 'Uncategorized') uncategorized.push(key)
  }
  if (typeof current === 'string'
    && current.toLowerCase() === category.toLowerCase()
    && current !== category) {
    category = current
  }
  if (typeof current !== 'string') added += 1
  else if (category !== current) changed += 1
  out[key] = category
}

// Carry over hand-kept entries the wiki's sigil data page lacks. Drop a typo
// copy like "X Sigil Sigil" when "X Sigil" is on the wiki.
const carried = []
for (const [name, category] of Object.entries(currentData)) {
  if (wikiKeys.has(name)) continue
  if (name.endsWith('Sigil Sigil') && wikiKeys.has(name.slice(0, -' Sigil'.length))) continue
  out[name] = category
  carried.push(name)
}

const total = Object.keys(out).length
if (total < MIN_SIGILS) {
  fail(`Only ${total} sigils were found (at least ${MIN_SIGILS} are needed), so nothing was written.`)
}

const outDir = process.env.OUT_DIR || path.join(process.cwd(), 'src-tauri', 'data', 'assets', 'data')
fs.mkdirSync(outDir, { recursive: true })
const tmpPath = `${currentFile}.tmp`
fs.writeFileSync(tmpPath, `${JSON.stringify(out, null, 2)}\n`)
fs.renameSync(tmpPath, currentFile)

console.log(`Sigils: ${total} total, ${added} added, ${changed} changed, ${uncategorized.length} under Uncategorized (no category on the wiki).`)
if (headingByBoxName === null) {
  console.log('Heading fallback was skipped: the Sigils page data was missing or unreadable.')
}
if (uncategorized.length > 0) {
  const shown = uncategorized.slice(0, 40)
  const more = uncategorized.length - shown.length
  console.log(`Uncategorized (no category on the wiki): ${shown.join(', ')}${more > 0 ? ` ... and ${more} more` : ''}`)
}
if (carried.length > 0) {
  console.log(`Kept from the older file (not on the wiki's sigil data page): ${carried.join(', ')}`)
}

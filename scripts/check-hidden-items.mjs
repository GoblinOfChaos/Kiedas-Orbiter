#!/usr/bin/env node
// Rechecks the hide list (placeholder-exceptions.json) against the saved wiki
// pages and reports hidden items that the wiki now shows a way to get.
// It only READS; it writes nothing.
//
// Env:
//   WIKI_ROOT  root folder that holds wiki_store (required)
//   APP_DIR    app folder that holds src-tauri/data/assets/data/placeholder-exceptions.json
//              (default: the current folder)

import fs from 'node:fs'
import path from 'node:path'

function fail(message) {
  console.log(message)
  process.exit(1)
}

const wikiRoot = process.env.WIKI_ROOT
if (!wikiRoot) {
  fail('No wiki folder was given: set WIKI_ROOT to the folder that holds the wiki_store folder.')
}

const appDir = process.env.APP_DIR || process.cwd()
const exceptionsFile = path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'placeholder-exceptions.json')

let exceptions = null
try {
  exceptions = JSON.parse(fs.readFileSync(exceptionsFile, 'utf8'))
} catch {
  fail(`Could not read the hide list (${exceptionsFile}): the file is missing or is not valid JSON, so no check was done.`)
}

const hiddenItems = Array.isArray(exceptions?.items) ? exceptions.items : []

const pagesFile = path.join(wikiRoot, 'wiki_store', 'pages.jsonl')
if (!fs.existsSync(pagesFile)) {
  fail(`Could not read the saved wiki pages (${pagesFile}): the file is missing, so no check was done.`)
}

const EXCLUDED_TITLE_PREFIXES = ['Module:', 'Template:', 'Update ', 'Hotfix']
function titleAllowed(title) {
  return !EXCLUDED_TITLE_PREFIXES.some(prefix => title.startsWith(prefix))
}

const pages = []
for (const line of fs.readFileSync(pagesFile, 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  let page
  try { page = JSON.parse(line) } catch { continue }
  if (!page || typeof page.title !== 'string') continue
  pages.push({ title: page.title, wikitext: String(page.wikitext ?? '') })
}

const acquisitionHeadingRe = /^==\s*(acquisition|availability)\s*==\s*$/i
const sigilNameRe = /^\|\s*name\s*=\s*(.+)$/i

function hasAcquisitionHeading(wikitext) {
  return wikitext.split(/\r?\n/).some(line => acquisitionHeadingRe.test(line.trim()))
}

function sigilBoxNames(wikitext) {
  const names = []
  let inBox = false
  for (const rawLine of wikitext.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!inBox) {
      if (line.startsWith('{{SigilBox')) inBox = true
      continue
    }
    if (line === '}}') {
      inBox = false
      continue
    }
    const match = sigilNameRe.exec(line)
    if (match) names.push(match[1].trim())
  }
  return names
}

const checked = []
for (const item of hiddenItems) {
  if (!item || typeof item !== 'object') continue
  if (typeof item.name !== 'string' || !item.name.trim()) continue
  checked.push({
    name: item.name,
    uniqueName: typeof item.uniqueName === 'string' ? item.uniqueName : String(item.uniqueName ?? ''),
  })
}

const flagged = []
for (const item of checked) {
  let pageTitle = null
  // Rule a: the item's own page has an Acquisition or Availability heading.
  for (const page of pages) {
    if (!titleAllowed(page.title)) continue
    if (page.title === item.name && hasAcquisitionHeading(page.wikitext)) {
      pageTitle = page.title
      break
    }
  }
  // Rule b: any page's SigilBox block names the item.
  if (pageTitle === null) {
    for (const page of pages) {
      if (!titleAllowed(page.title)) continue
      if (sigilBoxNames(page.wikitext).includes(item.name)) {
        pageTitle = page.title
        break
      }
    }
  }
  if (pageTitle !== null) flagged.push({ ...item, pageTitle })
}

flagged.sort((a, b) => a.name.localeCompare(b.name))

console.log(`Hidden items: ${checked.length} checked, ${flagged.length} possibly released.`)
if (flagged.length > 0) {
  for (const item of flagged) {
    console.log(`Possibly released: ${item.name} (${item.uniqueName}), wiki page "${item.pageTitle}"`)
  }
  console.log(`Each of these needs the owner's decision: take it off the hide list and give it a route, or confirm it stays hidden.`)
}

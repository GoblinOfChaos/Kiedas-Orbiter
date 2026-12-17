#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { toCurrentSourceSentences } from '../src/lib/acquisitionText.js'
import { readXmlPages, resourceInputsFromPages, rawSections } from './lib/xml-resource-inputs.mjs'

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..')
const outputFile = path.join(process.env.OUT_DIR || path.join(ROOT, 'src-tauri/data/assets/data'), 'wiki-resource-sources.json')

function decodeEntities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (full, entity) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16))
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10))
    return named[entity.toLowerCase()] ?? full
  })
}

function stripWikiMarkup(value) {
  let text = String(value || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref\b[^>]*\/>/gi, '')

  for (let i = 0; i < 8 && /{{[\s\S]*?}}/.test(text); i++) {
    text = text.replace(/{{([^{}]*)}}/g, (_, body) => {
      const parts = body.split('|')
      const template = parts[0].trim().toLowerCase()
      if (!parts[1] || /^(?:quote|in-game description|resourceinfobox|guide|navigation|buildrequire|customcollapsible|pagename)/i.test(template)) return ''
      if (/^(?:resource|spoilertext|pc|ver)$/i.test(template)) return parts[1]
      return ''
    })
  }
  text = text
    .replace(/\[\[([^\]|]+)#([^\]|]+)\|([^\]]+)\]\]/g, '$3')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
    .replace(/\[https?:\/\/[^\]]+\]/g, '')
    .replace(/'''?/g, '')
    .replace(/''/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/^\s*[|!].*$/gm, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[ \t]+/g, ' ')
  return decodeEntities(text).trim()
}

function plainHtml(value) {
  return stripWikiMarkup(String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/tr>/gi, '\n'))
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

function sentences(value) {
  return String(value || '').match(/[^.!?]+(?:[.!?]+|$)/g)?.map((part) => part.trim()).filter(Boolean) || []
}

function foundTextFromIntro(wikitext) {
  const intro = String(wikitext || '').split(/\n(?=={2,6}\s)/)[0]
  const paragraph = intro.split(/\n\s*\n/).find((part) =>
    /\b(?:found|obtained|acquired|harvested|dropped|rewarded|purchased|retrieved|collected|earned|mined|gathered)\b/i.test(part),
  ) || intro
  const found = toCurrentSourceSentences(paragraph).filter((sentence) =>
    /\b(?:found|obtained|acquired|harvested|dropped|rewarded|purchased|retrieved|collected|earned|mined|gathered)\b/i.test(sentence),
  )
  return found.join(' ')
}

function headerText(section) {
  const match = String(section || '').match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i)
  return match ? plainHtml(match[1]) : ''
}

function sectionBody(section) {
  const match = String(section || '').match(/<h[23][^>]*>[\s\S]*?<\/h[23]>/i)
  return match ? String(section).slice(match[0].length) : String(section)
}

function cells(row, tag) {
  return [...String(row).matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map((match) => match[1])
}

function parseNumber(value) {
  const match = String(value || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : null
}

function parseChance(value) {
  const match = String(value || '').match(/-?\d+(?:\.\d+)?\s*%/)
  return match ? Number((Number(match[0].replace('%', '')) / 100).toFixed(6)) : null
}

function parseQuantity(value) {
  const text = plainHtml(value)
  if (!text) return null
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : text
}

function parseNodes(value) {
  const listItems = [...String(value || '').matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
    .map((match) => plainHtml(match[1]))
    .filter(Boolean)
  if (listItems.length) return listItems
  const text = plainHtml(value)
  return text ? [text] : []
}

function parseMissionDrops(section) {
  const tables = [...String(section || '').matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((match) => match[0])
  const drops = []
  for (const table of tables) {
    const rows = [...table.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)].map((match) => match[0])
    const headers = rows.length ? cells(rows.shift(), 'th').map(plainHtml).map((header) => header.toLowerCase()) : []
    const missionIndex = headers.findIndex((header) => header === 'mission type')
    const sourceIndex = headers.findIndex((header) => header === 'source')
    const rotationIndex = headers.findIndex((header) => /rotation|drop table/.test(header))
    const chanceIndex = headers.findIndex((header) => /^chance/.test(header))
    const quantityIndex = headers.findIndex((header) => /^quantity/.test(header))
    const nodesIndex = headers.findIndex((header) => /star chart|nodes/.test(header))
    if (missionIndex < 0 || sourceIndex < 0 || chanceIndex < 0) continue
    for (const row of rows) {
      const values = cells(row, 'td')
      if (values.length <= Math.max(missionIndex, sourceIndex, chanceIndex)) continue
      const missionType = plainHtml(values[missionIndex])
      const source = plainHtml(values[sourceIndex])
      if (!missionType || !source || /no (?:mission|enemy) drop tables/i.test(source)) continue
      drops.push({
        missionType,
        source,
        // The game files every Entrati Lab bounty reward under rotation C (final stage); the wiki table writes A.
        rotationOrTable: missionType === 'Sanctum Anatomica Bounty' ? 'C' : rotationIndex >= 0 ? plainHtml(values[rotationIndex]) : null,
        chance: parseChance(values[chanceIndex]),
        quantity: quantityIndex >= 0 ? parseQuantity(values[quantityIndex]) : null,
        nodes: nodesIndex >= 0 ? parseNodes(values[nodesIndex]) : [],
      })
    }
  }
  return drops
}

function sourceLikeHeading(heading) {
  return /enemy|bount|vendor|market|acqui|drop|source|reward|shop|purchase/i.test(heading)
}

function parseWikitextSections(wikitext) {
  return [...String(wikitext || '').matchAll(/^(={2,3})\s*([^=]+?)\s*\1\s*\n([\s\S]*?)(?=^={2,3}\s*[^=].*?\s*\1\s*$|$)/gmi)]
    .map((match) => ({ heading: stripWikiMarkup(match[2]), text: match[3] }))
    .filter((section) => section.heading && section.text.trim() && sourceLikeHeading(section.heading))
}

// Headings whose wiki text is only an interactive map ({{Map|...}}). The saved rendering of such a section holds the
// whole map's pop-up notes (player tips, quiz questions), which are not ways to get the resource.
function mapOnlyHeadings(wikitext) {
  const out = new Set()
  for (const m of String(wikitext || '').matchAll(/^==\s*([^=\n]+?)\s*==\s*\n([\s\S]*?)(?=^==|$(?![\s\S]))/gm)) {
    if (/\{\{\s*Map\s*\|/i.test(m[2])) out.add(m[1].trim().toLowerCase())
  }
  return out
}

function collectOtherSections(page, renderedSections) {
  const sections = []
  const seen = new Set()
  const mapHeadings = mapOnlyHeadings(page.wikitext)
  for (const rendered of renderedSections || []) {
    const heading = headerText(rendered)
    if (!heading || /mission drop tables/i.test(heading) || !sourceLikeHeading(heading)) continue
    if (mapHeadings.has(heading.trim().toLowerCase())) continue
    const text = toCurrentSourceSentences(sectionBody(rendered)).join(' ')
    if (!text) continue
    const key = `${heading}\n${text}`
    if (!seen.has(key)) {
      seen.add(key)
      sections.push({ heading, text })
    }
  }
  for (const section of parseWikitextSections(page.wikitext)) {
    const text = toCurrentSourceSentences(section.text).join(' ')
    if (!text) continue
    const key = `${section.heading}\n${text}`
    if (!seen.has(key)) {
      seen.add(key)
      sections.push({ heading: section.heading, text })
    }
  }
  return sections
}

// Pages whose text is cut after the first sentence: the rest is wiki flavor text, not a way to get the item
// (Melee Upgrade Segment: "Installing it adds a Melee Arcane Slot..." showed up as a second source).
const FIRST_SENTENCE_ONLY = new Set(['melee upgrade segment'])
const firstSentence = (text) => String(text).replace(/^(.*?[.!?])(\s.*)?$/s, '$1')

function makeEntry(name, page, rendered, fetched, previous) {
  const hasTemplate = Boolean(previous) && /\{\{\s*DropLocations\b/i.test(page.wikitext)
  const parsedDrops = (rendered || []).filter((section) => /mission drop tables/i.test(headerText(section))).flatMap(parseMissionDrops)
  // Never lose saved drops: keep the old list when the page holds the unexpanded template, or when the new page gives none.
  const carryDrops = Boolean(previous) && (hasTemplate || (parsedDrops.length === 0 && (previous.drops || []).length > 0))
  const drops = carryDrops ? previous.drops || [] : parsedDrops
  const cut = FIRST_SENTENCE_ONLY.has(name.toLowerCase())
  const otherSections = collectOtherSections(page, rendered).map((s) => (cut ? { ...s, text: firstSentence(s.text) } : s))
  const isDropTable = (section) => /^(?:mission|enemy) drop tables$/i.test(section.heading.trim())
  const savedTables = previous ? (previous.otherSections || []).filter(isDropTable) : []
  const newHasTables = otherSections.some(isDropTable)
  const carryTables = hasTemplate || (!newHasTables && savedTables.length > 0)
  if (carryTables) {
    for (let i = otherSections.length - 1; i >= 0; i--) if (isDropTable(otherSections[i])) otherSections.splice(i, 1)
    otherSections.push(...savedTables)
  }
  const foundText = cut ? firstSentence(foundTextFromIntro(page.wikitext) || '') : foundTextFromIntro(page.wikitext)
  if (!foundText && drops.length === 0 && otherSections.length === 0) return null
  return {
    name,
    url: page.url || rendered?.url || `https://wiki.warframe.com/w/${encodeURIComponent(name.replaceAll(' ', '_'))}`,
    revid: page.revid ?? rendered?.revid ?? null,
    fetched: page.fetched || fetched || null,
    ...(page.timestamp ? { timestamp: page.timestamp, source: 'xml-wiki/pages.jsonl' } : {}),
    ...(foundText ? { foundText } : {}),
    drops,
    otherSections,
  }
}

function writeCompactObject(entries) {
  const lines = ['{']
  const names = Object.keys(entries).sort((a, b) => a.localeCompare(b))
  names.forEach((key, index) => {
    const comma = index === names.length - 1 ? '' : ','
    lines.push(`${JSON.stringify(key)}:${JSON.stringify(entries[key])}${comma}`)
  })
  lines.push('}\n')
  return lines.join('\n')
}

// Pages about a mission key: their reward lists describe what the mission gives, not how to get the key itself
// (the key's own route is the Market/Baro line in the missing-routes data).
const SKIPPED_PAGES = new Set(['Baro Void-Signal', "Enter Nihil's Oubliette"])

export function buildWikiResourceSources(pagesData, sectionsData = { pages: {} }, previous = {}, counts = {}) {
  const entries = { ...previous }
  let rebuilt = 0
  let carried = 0
  for (const name of Object.keys(pagesData.pages || {}).sort((a, b) => a.localeCompare(b))) {
    if (SKIPPED_PAGES.has(name)) continue
    const page = pagesData.pages[name]
    const key = name.toLowerCase()
    const entry = makeEntry(name, page, sectionsData.pages?.[name]?.sections_html, pagesData.fetched, previous[key])
    if (entry) {
      entries[key] = entry
      rebuilt++
      if (previous[key] && /\{\{\s*DropLocations\b/i.test(page.wikitext)) carried++
    }
  }
  counts.rebuilt = rebuilt
  counts.kept = Object.keys(previous).filter(key => entries[key] === previous[key]).length
  counts.carried = carried
  return writeCompactObject(entries)
}

// Arcane pages use either Acquisition template arguments, prose below an
// empty template, or a normal Acquisition heading. Read only that area;
// effects, notes and patch history are never acquisition evidence.
export function buildWikiArcaneAcquisitions(pages, previous = {}) {
  const result = { ...previous }
  for (const [title, page] of pages) {
    const text = String(page.wikitext || '').replace(/<!--[\s\S]*?-->/g, '')
    if (page.ns !== 0 || !/\{\{\s*ArcaneBox\b/i.test(text)) continue
    const chunks = rawSections(text).filter(section => /^Acquisition$/i.test(section.heading.trim())).map(section => section.text)
    // Balance templates so links and nested currency templates keep their
    // own pipes and closing braces inside the Acquisition argument.
    const start = /\{\{\s*Acquisition\s*(?=[|}])/gi
    for (const match of text.matchAll(start)) {
      let depth = 1
      let end = match.index + match[0].length
      for (; end < text.length && depth; end++) {
        if (text.slice(end, end + 2) === '{{') { depth++; end++ }
        else if (text.slice(end, end + 2) === '}}') { depth--; end++ }
      }
      if (depth) continue
      const argument = text.slice(match.index + match[0].length, end - 2).replace(/^\|/, '')
      if (argument.trim()) chunks.push(argument)
      // An empty template may be followed by vendor bullets without a heading.
      const following = text.slice(end).split(/^={2,6}[^\n]*$/m)[0]
      chunks.push(following)
    }
    const sources = [...new Set(chunks.flatMap(chunk => toCurrentSourceSentences(chunk
      .replace(/^\s*\*+\s*/gm, '')
      .replace(/\{\{\s*PAGENAME\s*\}\}/gi, title))))]
      .filter(line => /\b(?:awarded|purchased|bought|sold|reward|obtained|acquired|dropped)\b/i.test(line))
      .map(text => ({ text, source: 'Warframe Wiki saved XML' }))
    if (!sources.length) continue
    result[title.toLowerCase()] = {
      name: title, section: 'Acquisition', sources,
      url: `https://wiki.warframe.com/w/${encodeURIComponent(title.replaceAll(' ', '_'))}`,
      ...(page.timestamp ? { timestamp: page.timestamp } : {}),
    }
  }
  return result
}

// Only run when launched directly (node scripts/build-wiki-resource-sources.mjs),
// never as a side effect of importing buildWikiResourceSources in a test.
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const pages = await readXmlPages(process.env.WIKI_ROOT ? path.join(process.env.WIKI_ROOT, 'wiki_store/pages.jsonl') : undefined)
  const { pagesData, sectionsData } = resourceInputsFromPages(pages)
  const previous = JSON.parse(fs.readFileSync(outputFile, 'utf8'))
  const pageOutputFile = path.join(path.dirname(outputFile), 'wiki-page-acquisition.json')
  const previousPages = fs.existsSync(pageOutputFile) ? JSON.parse(fs.readFileSync(pageOutputFile, 'utf8')) : {}
  const pageOutput = buildWikiArcaneAcquisitions(pages, previousPages)
  const counts = {}
  const output = buildWikiResourceSources(pagesData, sectionsData, previous, counts)
  fs.writeFileSync(outputFile, output)
  fs.writeFileSync(pageOutputFile, `${JSON.stringify(pageOutput, null, 2)}\n`)
  console.log(`wrote ${output.split('\n').length - 3} wiki resource entries to ${path.relative(ROOT, outputFile)}: ${counts.rebuilt} rebuilt, ${counts.kept} kept entirely, ${counts.carried} with drop tables carried forward`)
}

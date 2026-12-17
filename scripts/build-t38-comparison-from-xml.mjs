#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..')
const defaultXmlPages = '/home/jedwards/kiedas-orbiter/wiki_store/pages.jsonl'
const defaultOutput = path.join(ROOT, 'tests/t38-comparison.json')

function cleanWikiText(raw) {
  return String(raw || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref\b[^>]*\/>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[\[File:[^\]]+\]\]/gi, '')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\]\]/g, '$1')
    .replace(/\{\{Arcane\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1')
    .replace(/\{\{Resource\|([^|}]+)(?:\|([^}|]+))?(?:\|[^}]*)?\}\}/gi, (_, a, b) => b || a)
    .replace(/\{\{sc\|([^}]+)\}\}/gi, '$1 Standing')
    .replace(/\{\{D\|([^}]+)\}\}/gi, '$1')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/'{2,}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractLinks(raw) {
  const links = []
  const seen = new Set()
  for (const m of String(raw || '').matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/g)) {
    const target = m[1].trim()
    if (!target || /^(?:File|Category|Special|Module):/i.test(target)) continue
    if (!seen.has(target)) {
      seen.add(target)
      links.push(target)
    }
  }
  return links
}

export function parseArcaneModuleData(wikitext) {
  const arcanes = []
  if (!wikitext) return arcanes
  let current = null
  for (const rawLine of String(wikitext).split('\n')) {
    const start = rawLine.match(/^\t\t\["([^"]+)"\]\s*=\s*\{/)
    if (start) {
      current = { key: start[1], name: start[1], uniqueName: null }
      continue
    }
    if (!current) continue
    if (rawLine === '\t\t},' || rawLine === '\t\t}') {
      if (current.name && current.uniqueName) {
        arcanes.push({ name: current.name, uniqueName: current.uniqueName })
      }
      current = null
      continue
    }
    const nameMatch = rawLine.match(/^\t\t\tName\s*=\s*"([^"]+)"/)
    if (nameMatch) current.name = nameMatch[1]
    const internalMatch = rawLine.match(/^\t\t\tInternalName\s*=\s*"([^"]+)"/)
    if (internalMatch) current.uniqueName = internalMatch[1]
  }
  return arcanes
}

export function parseArcaneEnhancementPage(wikitext) {
  const byName = new Map()
  if (!wikitext) return byName
  const lines = String(wikitext).split('\n')
  let sectionName = null
  let inTable = false
  let currentRow = []
  let sectionProse = []
  let tableHeader = ''

  const flushRow = () => {
    if (!currentRow.length || !sectionName) {
      currentRow = []
      return
    }
    const rowText = currentRow.join('\n')
    const arcaneMatch = rowText.match(/\{\{Arcane\|([^|}]+)/i)
    if (arcaneMatch) {
      const name = arcaneMatch[1].trim()
      // Split cells by line-leading '|' (outside nested tables)
      const cells = rowText.split(/\n\|(?![-}])/).map((c) => c.trim())
      const lastCell = cells[cells.length - 1] || ''
      // An effects table has no location column: the source is the paragraph above it.
      const hasLocation = /location|source|found|obtain|acqui|drop/i.test(tableHeader) || !/effect/i.test(tableHeader)
      const text = hasLocation ? cleanWikiText(lastCell) : ''
      const links = extractLinks(lastCell)
      byName.set(name.toLowerCase(), {
        wikiSection: sectionName,
        wikiSource: text ? 'location-column' : 'section-prose',
        wikiText: text || cleanWikiText(sectionProse.join(' ')),
        wikiLinks: text ? links : extractLinks(sectionProse.join(' ')),
      })
    }
    currentRow = []
  }

  for (const line of lines) {
    const heading = line.match(/^(={2,3})\s*([^=]+?)\s*\1\s*$/)
    if (heading) {
      flushRow()
      inTable = false
      sectionName = heading[2].trim()
      sectionProse = []
      continue
    }
    if (!sectionName) continue
    if (/^\{\|/.test(line.trim())) {
      inTable = true
      tableHeader = ''
      currentRow = []
      continue
    }
    if (inTable && /^\|\}/.test(line.trim())) {
      flushRow()
      inTable = false
      continue
    }
    if (inTable) {
      if (/^\|-/.test(line.trim())) {
        flushRow()
      } else if (/^!/.test(line.trim())) {
        tableHeader += ' ' + line
      } else {
        currentRow.push(line)
      }
    } else if (line.trim() && !line.trim().startsWith('{{Main') && !line.trim().startsWith('[[')) {
      sectionProse.push(line.trim())
    }
  }
  flushRow()
  return byName
}

export async function buildT38ComparisonFromXml(xmlPagesPath = defaultXmlPages) {
  let arcaneModuleWikitext = null
  let arcaneEnhancementWikitext = null
  const rl = readline.createInterface({
    input: fs.createReadStream(xmlPagesPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  })
  for await (const line of rl) {
    if (!line.trim()) continue
    const record = JSON.parse(line)
    if (record.title === 'Module:Arcane/data') arcaneModuleWikitext = record.wikitext
    else if (record.title === 'Arcane Enhancement') arcaneEnhancementWikitext = record.wikitext
    if (arcaneModuleWikitext && arcaneEnhancementWikitext) break
  }

  const arcanes = parseArcaneModuleData(arcaneModuleWikitext)
  const wikiByName = parseArcaneEnhancementPage(arcaneEnhancementWikitext)
  const results = arcanes.map(({ name, uniqueName }) => {
    const wiki = wikiByName.get(name.toLowerCase()) || null
    return {
      name,
      uniqueName,
      wikiSection: wiki ? wiki.wikiSection : null,
      wikiSource: wiki ? wiki.wikiSource : null,
      wikiText: wiki ? wiki.wikiText : null,
      wikiLinks: wiki ? wiki.wikiLinks : [],
    }
  })
  const gaps = results.filter(row => !row.wikiText).map(row => row.name)
  return { source: 'xml-wiki/pages.jsonl', results, gaps }
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const data = await buildT38ComparisonFromXml(defaultXmlPages)
  fs.writeFileSync(defaultOutput, `${JSON.stringify(data, null, 1)}\n`)
  console.log(`wrote ${data.results.length} arcane entries to ${path.relative(ROOT, defaultOutput)}`)
}

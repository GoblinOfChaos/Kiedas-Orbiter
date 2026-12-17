#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// The saved wiki lives two folders above the app folder (override with WIKI_ROOT).
const WIKI_ROOT = process.env.WIKI_ROOT || path.resolve(ROOT, '..', '..')
export const DEFAULT_PAGES_FILE = path.join(WIKI_ROOT, 'wiki_store/pages.jsonl')
export const DEFAULT_REDIRECTS_FILE = path.join(WIKI_ROOT, 'wiki_store/redirects.json')
export const DEFAULT_DATA_DIR = path.join(ROOT, 'src-tauri/data/assets/data')
export const DEFAULT_REPORT_FILE = path.join(ROOT, 'scripts/wiki-audit/out/unsupported-pdf-routes.json')
export const GROUPS = ['resources', 'cosmetics', 'other']

function normalizePunctuation(value) {
  return String(value ?? '')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u00A0/g, ' ')
}

function decodeHtmlEntities(value) {
  return String(value ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;/gi, '-')
    .replace(/&mdash;/gi, '-')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

/**
 * Convert raw MediaWiki markup into plain text.
 * Based on scripts/wiki-audit/make-verified-routes.mjs cleanMarkup,
 * extended to handle PAGENAME, HTML tags/entities, and table syntax.
 */
const INLINE_FIRST_ARG_TEMPLATES = new Set([
  'nc', 'i', 'resource', 'wf', 'w', 'm', 'cosmetic', 'mod', 'arcane', 'relic',
  'syndicate', 'faction', 'planet', 'node', 'mission', 'enemy', 'quest',
  'companion', 'focus', 'school', 'dmg', 'd', 'icon', 'l', 'ver', 'cc', 'p', 'c',
  'ducats', 'standing', 'aya', 'credits', 'plat', 'platinum',
])

export function wikitextToPlain(wikitext, pageTitle = '') {
  let text = decodeHtmlEntities(normalizePunctuation(wikitext))
  text = text
    .replace(/<!--[^]*?-->/g, ' ')
    .replace(/<ref\b[^>]*\/>/gi, ' ')
    .replace(/<ref\b[^>]*>[^]*?<\/ref>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][a-z0-9]*(?:\s[^>]*)?>/gi, ' ')

  if (pageTitle) {
    text = text.replace(/\{\{\s*(?:FULL)?PAGENAME\s*\}\}/gi, pageTitle)
    text = text.replace(/\{\{\s*SUBPAGENAME\s*\}\}/gi, pageTitle.split('/').pop() || pageTitle)
  }

  for (let round = 0; round < 6; round += 1) {
    const next = text.replace(/\{\{\s*([^|{}]+)(?:\|([^{}]*))?\}\}/g, (_, name, body = '') => {
      const trimmedName = name.trim()
      if (/^(?:FULL)?PAGENAME$/i.test(trimmedName) && pageTitle) return pageTitle
      const parts = [trimmedName, ...body.split('|')]
        .map((part) => part.trim())
        .filter((part) => part && !/^[A-Za-z0-9_-]+\s*=/.test(part))
      if (parts.length <= 1) return parts[0] || ''
      if (INLINE_FIRST_ARG_TEMPLATES.has(trimmedName.toLowerCase())) return parts[1]
      return parts.slice(1).join(' ')
    })
    if (next === text) break
    text = next
  }

  return text
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, ' ')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target)
    .replace(/\[https?:\/\/[^\s\]]+(?:\s+([^\]]+))?\]/g, (_, label) => label || '')
    .replace(/'{2,}/g, '')
    .replace(/\{\||\|\}|\|-|\|\||!!/g, ' ')
    .replace(/^=+\s*|\s*=+$/gm, ' ')
    .replace(/^[*#:;|!]+\s*/gm, ' ')
    .replace(/\bPAGENAME\b/g, pageTitle || 'This item')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Strip PDF print/copy-paste artifacts from a saved quote.
 */
export function cleanPdfQuote(quote) {
  let text = decodeHtmlEntities(normalizePunctuation(quote))
  const editMatch = text.match(/^.{0,160}?\[edit\s*\|\s*edit source\]\s*/i)
  if (editMatch && text.length - editMatch[0].length >= 25) {
    text = text.slice(editMatch[0].length)
  }
  text = text
    .replace(/^.*?Maintenance\s*(?:📝\s*)?Update\s+Infobox\s+Data\s*/i, '')
    .replace(/\[edit\s*\|\s*edit source\]/gi, ' ')
    .replace(/\[edit\]/gi, ' ')
    .replace(/\[\d+\]/g, '')
    .replace(/[▲▼]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text
}

/**
 * Normalize text for comparison: lowercase and remove all whitespace
 * so PDF spacing glitches (e.g. "Baro Ki'T eer") match wiki text ("Baro Ki'Teer").
 */
export function compactText(value) {
  return normalizePunctuation(value).toLowerCase().replace(/\s+/g, '')
}

export function loadXmlWiki({
  pagesFile = DEFAULT_PAGES_FILE,
  redirectsFile = DEFAULT_REDIRECTS_FILE,
} = {}) {
  const pages = new Map()
  const pagesLower = new Map()
  for (const line of fs.readFileSync(pagesFile, 'utf8').split('\n')) {
    if (!line.trim()) continue
    const page = JSON.parse(line)
    pages.set(page.title, page)
    pagesLower.set(page.title.toLowerCase(), page)
  }

  const redirects = new Map()
  const redirectsLower = new Map()
  if (fs.existsSync(redirectsFile)) {
    const raw = JSON.parse(fs.readFileSync(redirectsFile, 'utf8'))
    for (const [from, to] of Object.entries(raw)) {
      redirects.set(from, to)
      redirectsLower.set(from.toLowerCase(), to)
    }
  }

  return { pages, pagesLower, redirects, redirectsLower }
}

export function resolveWikiPage(wiki, title) {
  let current = String(title ?? '')
  const visited = new Set()
  for (let hop = 0; hop < 6; hop += 1) {
    if (visited.has(current)) break
    visited.add(current)

    const exactPage = wiki.pages.get(current)
    if (exactPage) return { page: exactPage, resolvedTitle: exactPage.title }

    const lowerPage = wiki.pagesLower.get(current.toLowerCase())
    if (lowerPage) return { page: lowerPage, resolvedTitle: lowerPage.title }

    const next = wiki.redirects.get(current) ?? wiki.redirectsLower.get(current.toLowerCase())
    if (!next) break
    current = next
  }
  return { page: null, resolvedTitle: null }
}

/**
 * Check whether a PDF-archive quote is supported by the XML wiki page text.
 * Matching rule:
 * 1. Resolve page title (following wiki_store/redirects.json).
 * 2. Convert page wikitext to plain text (expanding templates, links, bold/italic, HTML).
 * 3. Strip PDF UI chrome ([edit | edit source], ▲/▼, leading TOC prefix) from the quote.
 * 4. Compare case-insensitively with all whitespace removed (ignoring PDF spacing glitches).
 */
export function checkQuoteAgainstPage(quote, page) {
  if (!page) return { supported: false, reason: 'missing wiki page' }
  if (quote && page.wikitext.includes(quote)) return { supported: true }
  const plainPage = wikitextToPlain(page.wikitext, page.title)
  const compactPage = compactText(plainPage)

  const cleanedQuote = cleanPdfQuote(quote)
  const compactQuote = compactText(cleanedQuote)
  if (compactQuote && compactPage.includes(compactQuote)) {
    return { supported: true }
  }

  // Fallback: also check raw quote compacted (in case TOC prefix stripping removed too much)
  const compactRaw = compactText(decodeHtmlEntities(quote))
  if (compactRaw && compactPage.includes(compactRaw)) {
    return { supported: true }
  }

  return { supported: false, reason: 'quote not found on XML wiki page' }
}

export function verifyGroup(group, { wiki, dataDir = DEFAULT_DATA_DIR } = {}) {
  const filePath = path.join(dataDir, `verified-routes.${group}.json`)
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))

  let totalPdfRoutes = 0
  let supportedCount = 0
  let notFoundCount = 0
  const notFoundExamples = []

  for (const [uniqueName, entry] of Object.entries(data)) {
    for (const route of entry.routes || []) {
      if (route.source?.archive !== 'wiki_pdf_archive') continue
      totalPdfRoutes += 1
      const { page } = resolveWikiPage(wiki, route.source.page)
      const result = checkQuoteAgainstPage(route.source.quote, page)
      if (result.supported) {
        supportedCount += 1
      } else {
        notFoundCount += 1
        notFoundExamples.push({
          group,
          uniqueName,
          name: entry.name,
          page: route.source.page,
          quote: route.source.quote,
          reason: result.reason,
        })
      }
    }
  }

  return {
    group,
    filePath,
    data,
    totalPdfRoutes,
    supportedCount,
    notFoundCount,
    notFoundExamples,
  }
}

export function relabelGroups({
  wiki = loadXmlWiki(),
  dataDir = DEFAULT_DATA_DIR,
  reportFile = DEFAULT_REPORT_FILE,
  write = true,
} = {}) {
  const results = []
  const unsupported = []
  let totalRelabelled = 0

  for (const group of GROUPS) {
    const filePath = path.join(dataDir, `verified-routes.${group}.json`)
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    let supportedCount = 0
    let notFoundCount = 0
    const notFoundExamples = []

    for (const [uniqueName, entry] of Object.entries(data)) {
      for (const route of entry.routes || []) {
        if (route.source?.archive !== 'wiki_pdf_archive') continue
        const { page } = resolveWikiPage(wiki, route.source.page)
        const check = checkQuoteAgainstPage(route.source.quote, page)
        if (check.supported) {
          supportedCount += 1
          totalRelabelled += 1
          if (write) {
            route.source.archive = 'wiki_store_text' // plain-text match, weaker than the word-for-word 'wiki_store'
          }
        } else {
          notFoundCount += 1
          const item = {
            uniqueName,
            page: route.source.page,
            quote: route.source.quote,
            reason: check.reason,
          }
          notFoundExamples.push(item)
          unsupported.push({
            uniqueName,
            page: route.source.page,
            quote: route.source.quote,
          })
        }
      }
    }

    if (write) {
      fs.writeFileSync(filePath, `${JSON.stringify(data, null, 1)}\n`)
    }

    results.push({
      group,
      supportedCount,
      notFoundCount,
      notFoundExamples,
    })
  }

  if (write) {
    fs.mkdirSync(path.dirname(reportFile), { recursive: true })
    fs.writeFileSync(reportFile, `${JSON.stringify(unsupported, null, 2)}\n`)
  }

  return { results, unsupported, totalRelabelled }
}

function parseCliArgs(argv) {
  let group = null
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--group' && argv[i + 1]) {
      group = argv[i + 1]
      i += 1
    } else if (!argv[i].startsWith('-') && !group) {
      group = argv[i]
    }
  }
  return { group }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { group } = parseCliArgs(process.argv.slice(2))
  const targetGroups = group ? [group] : GROUPS
  for (const g of targetGroups) {
    if (!GROUPS.includes(g)) {
      console.error(`Unknown group: ${g}. Expected one of: ${GROUPS.join(', ')}`)
      process.exit(1)
    }
  }

  const wiki = loadXmlWiki()
  for (const g of targetGroups) {
    const res = verifyGroup(g, { wiki })
    console.log(`[${g}] total=${res.totalPdfRoutes} supported=${res.supportedCount} not_found=${res.notFoundCount}`)
    for (const ex of res.notFoundExamples.slice(0, 10)) {
      console.log(`  - ${ex.uniqueName} (${ex.page}): ${ex.reason} | quote=${JSON.stringify(ex.quote.slice(0, 100))}`)
    }
  }
}

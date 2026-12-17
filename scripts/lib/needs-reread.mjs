import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { checkQuoteAgainstPage, loadXmlWiki, resolveWikiPage } from '../verify-verified-routes-xml.mjs'

const ROUTE_FILES = [
  'src-tauri/data/assets/data/verified-routes.resources.json',
  'src-tauri/data/assets/data/verified-routes.cosmetics.json',
  'src-tauri/data/assets/data/verified-routes.other.json',
]

export function needsRereadPath(wikiRoot) {
  return path.join(wikiRoot, 'wiki_xml_export', 'update-home', 'needs-reread.json')
}

export function readNeedsReread(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return { items: [] }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    if (Array.isArray(parsed)) return { items: parsed.filter(Boolean) }
    if (Array.isArray(parsed?.items)) return { items: parsed.items.filter(Boolean) }
  } catch {
    // ignore corrupt file
  }
  return { items: [] }
}

export function quoteTupleKey(key, page, quote) {
  return `${String(key ?? '')}\0${String(page ?? '')}\0${String(quote ?? '')}`
}

export function parkedQuoteSet(items) {
  const set = new Set()
  for (const item of items || []) {
    if (!item || typeof item.key !== 'string') continue
    set.add(quoteTupleKey(item.key, item.page, item.quote))
  }
  return set
}

export function loadParkedQuoteSet(filePath) {
  return parkedQuoteSet(readNeedsReread(filePath).items)
}

export function isParkedQuote(set, key, page, quote) {
  return set.has(quoteTupleKey(key, page, quote))
}

export function findUnsupportedQuotes({ appDir, root }) {
  const pagesFile = path.join(root, 'wiki_store', 'pages.jsonl')
  if (!fs.existsSync(pagesFile)) return []
  const redirectsFile = path.join(root, 'wiki_store', 'redirects.json')
  const wiki = loadXmlWiki({ pagesFile, redirectsFile })
  const bad = []
  for (const rel of ROUTE_FILES) {
    const full = path.join(appDir, rel)
    if (!fs.existsSync(full)) continue
    const data = JSON.parse(fs.readFileSync(full, 'utf8'))
    for (const [uniqueName, entry] of Object.entries(data)) {
      for (const route of entry.routes || []) {
        if (!String(route.source?.archive || '').startsWith('wiki_store')) continue
        const { page } = resolveWikiPage(wiki, route.source.page)
        const check = checkQuoteAgainstPage(route.source.quote, page)
        if (!check.supported) {
          bad.push({
            key: uniqueName,
            name: entry.name || uniqueName,
            page: route.source.page,
            quote: route.source.quote,
            reason: check.reason === 'missing wiki page' ? 'page missing' : 'quote not found',
          })
        }
      }
    }
  }
  return bad
}

export async function appendNeedsReread({ root, entries, today }) {
  const filePath = needsRereadPath(root)
  const existing = readNeedsReread(filePath)
  const items = [...existing.items]
  const seen = parkedQuoteSet(items)
  const added = []
  for (const entry of entries || []) {
    const tuple = quoteTupleKey(entry.key, entry.page, entry.quote)
    if (seen.has(tuple)) continue
    seen.add(tuple)
    const record = {
      key: entry.key,
      name: entry.name || entry.key,
      page: entry.page,
      quote: entry.quote,
      reason: entry.reason || 'quote not found',
      firstSeen: today,
    }
    items.push(record)
    added.push(record)
  }
  if (added.length > 0) {
    await fsp.mkdir(path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`
    await fsp.writeFile(tmp, `${JSON.stringify({ items }, null, 2)}\n`, 'utf8')
    await fsp.rename(tmp, filePath)
  }
  return { filePath, added, items }
}

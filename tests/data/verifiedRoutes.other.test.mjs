import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  DEFAULT_PAGES_FILE,
  DEFAULT_REPORT_FILE,
  checkQuoteAgainstPage,
  loadXmlWiki,
  resolveWikiPage,
  verifyGroup,
} from '../../scripts/verify-verified-routes-xml.mjs'
import { isParkedQuote, loadParkedQuoteSet, needsRereadPath } from '../../scripts/lib/needs-reread.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const scope = JSON.parse(readFileSync(path.join(root, 'docs/agent-context/briefs-2026-10-03/data/zero-other.json'), 'utf8'))
const resolved = JSON.parse(readFileSync(path.join(root, 'src-tauri/data/assets/data/verified-routes.other.json'), 'utf8'))
const unresolved = JSON.parse(readFileSync(path.join(root, 'src-tauri/data/assets/data/verified-routes.other.unresolved.json'), 'utf8'))
const allKeys = new Set(scope.map((entry) => entry.uniqueName))
const kinds = new Set(['drop', 'vendor', 'market', 'quest', 'event', 'crafting', 'reward', 'not_obtainable'])
const history = /(?:19|20)\d{2}|Update\s+\d|originally|formerly|first available|previously/i
const notObtainableProof = /\b(?:not obtainable|no longer|no way to obtain|unavailable|discontinued|retired|previously obtainable|remain exclusive)\b/i

test('other verified routes are mutually exclusive and cover scope items', () => {
  const actual = new Set([...Object.keys(resolved), ...Object.keys(unresolved)])
  const missing = [...allKeys].filter((key) => !actual.has(key))
  assert.equal(missing.length, 0, `first 5 missing: ${JSON.stringify(missing.slice(0, 5))}`)
  for (const key of Object.keys(resolved)) {
    if (resolved[key].routes?.some((r) => r.source?.revid !== undefined)) continue
    assert.equal(Object.hasOwn(unresolved, key), false, key)
  }
})

test('other resolved routes have structured, current-only text', () => {
  for (const [key, entry] of Object.entries(resolved)) {
    assert.ok(entry.name, key)
    assert.ok(Array.isArray(entry.routes) && entry.routes.length > 0, key)
    for (const route of entry.routes) {
      assert.ok(kinds.has(route.kind), `${key}: ${route.kind}`)
      const maxLen = String(route.source?.archive).startsWith('wiki_store') ? 240 : 200
      assert.ok(route.text && route.text.length <= maxLen, key)
      if (route.source?.revid === undefined) assert.equal(history.test(route.text), false, `${key}: ${route.text}`)
      assert.equal(/[={{|}}]/.test(route.text), false, `${key}: ${route.text}`)
      assert.ok(route.place, key)
      assert.ok(['wiki_store', 'wiki_store_text', 'wiki_pdf_archive'].includes(route.source?.archive), `${key}: ${route.source?.archive}`)
      assert.ok(route.source?.page && route.source?.url && route.source?.quote, key)
      assert.equal(route.source.url, `https://wiki.warframe.com/w/${route.source.page.replaceAll(' ', '_')}`, key)
      if (route.kind === 'not_obtainable') assert.ok(notObtainableProof.test(route.source.quote) || /^Nightwave\//i.test(route.source.page), `${key}: unproven not_obtainable route`)
      if (route.price) {
        assert.equal(typeof route.price.amount, 'number', key)
        assert.ok(route.price.amount >= 0 && route.price.currency, key)
      }
    }
  }
})

test('other unresolved entries explain the evidence gap', () => {
  for (const [key, entry] of Object.entries(unresolved)) {
    assert.ok(entry.name && entry.reason, key)
    assert.ok(Array.isArray(entry.pagesChecked) && entry.pagesChecked.length > 0, key)
  }
})

test('small squad restores preserve both documented Market blueprint routes', () => {
  const restoreKeys = [
    '/Lotus/Types/Restoratives/TeamAmmoTotem',
    '/Lotus/Types/Restoratives/TeamEnergyTotem',
    '/Lotus/Types/Restoratives/TeamHeal',
    '/Lotus/Types/Restoratives/TeamHealTotem',
    '/Lotus/Types/Restoratives/TeamShieldTotem',
  ]
  for (const key of restoreKeys) {
    const routes = resolved[key].routes
    assert.equal(routes.length, 2, key)
    assert.deepEqual(routes.map((route) => route.kind), ['market', 'market'], key)
    assert.deepEqual(routes.map((route) => route.price), [
      { amount: 500, currency: 'Credits' },
      { amount: 250000, currency: 'Credits' },
    ], key)
    assert.match(routes[0].text, /1x blueprint/)
    assert.match(routes[1].text, /10x blueprint/)
  }
})

test('XML wiki verifier confirms wiki_store quotes and unsupported report', (t) => {
  if (!existsSync(DEFAULT_PAGES_FILE)) {
    t.skip('wiki_store/pages.jsonl is not present')
    return
  }
  const wiki = loadXmlWiki()
  const wikiRoot = process.env.WIKI_ROOT || path.resolve(root, '..', '..')
  const parked = loadParkedQuoteSet(process.env.NEEDS_REREAD_FILE || needsRereadPath(wikiRoot))
  const bad = []
  for (const [uniqueName, entry] of Object.entries(resolved)) {
    for (const route of entry.routes) {
      if (!String(route.source.archive).startsWith('wiki_store')) continue
      if (isParkedQuote(parked, uniqueName, route.source.page, route.source.quote)) continue
      const { page } = resolveWikiPage(wiki, route.source.page)
      const check = checkQuoteAgainstPage(route.source.quote, page)
      if (!check.supported) bad.push({ uniqueName, page: route.source.page, reason: check.reason })
    }
  }
  assert.equal(bad.length, 0, `first 5 unsupported wiki_store routes: ${JSON.stringify(bad.slice(0, 5))}`)

  const pdfCheck = verifyGroup('other', { wiki })
  assert.equal(pdfCheck.supportedCount, 0, 'no supported wiki_pdf_archive routes should remain')
  if (existsSync(DEFAULT_REPORT_FILE)) {
    const report = JSON.parse(readFileSync(DEFAULT_REPORT_FILE, 'utf8'))
    const reportedKeys = new Set(report.map((item) => item.uniqueName))
    const missingFromReport = pdfCheck.notFoundExamples.filter((ex) => !reportedKeys.has(ex.uniqueName))
    assert.equal(missingFromReport.length, 0, `first 5 missing from report: ${JSON.stringify(missingFromReport.slice(0, 5))}`)
  }
})

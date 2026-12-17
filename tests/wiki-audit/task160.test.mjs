import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { auditItems, extractWikiFacts } from '../../scripts/wiki-audit/audit.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WIKI_DIR = process.env.WIKI_AUDIT_WIKI_DIR || '/home/jedwards/kiedas-orbiter/wiki_store'
const MODULE_DIR = process.env.WIKI_AUDIT_MODULE_DIR || '/home/jedwards/kiedas-orbiter/wiki_xml_export/module-json'
const PAGES_FILE = path.join(WIKI_DIR, 'pages.jsonl')
const OLD_REPORT_FILE = path.join(REPO, 'scripts/wiki-audit/out-2026-11-22/audit-report.json')
const OLD_APP_ROUTES_FILE = path.join(REPO, 'scripts/wiki-audit/out-2026-11-22/app-routes.json')

const voltPrimePage = { title: 'Volt/Prime', wikitext: '==Acquisition==\n* Volt Prime is available from Prime Access and can be purchased from the Prime Vault during Prime Resurgence.' }
const voltCosmeticsPage = { title: 'Volt/Cosmetics', wikitext: '==Gemini Skins==\n* [[Volt Prime]] Gemini Skin can be purchased individually for 275, which also includes the emote.' }

test('TASK-160: Prime warframes match the Prime page, not a cosmetics page', () => {
  const routes = { v: { name: 'Volt Prime', category: 'warframes', sources: [{ type: 'market', text: 'Available from Prime Access.' }] } }
  const reports = auditItems({ appRoutes: routes, pages: [voltPrimePage, voltCosmeticsPage], redirects: {}, modules: {} })
  const report = reports.find((entry) => entry.name === 'Volt Prime')
  assert.equal(report.matchedBy, 'prime page variant', `matchedBy was: ${report.matchedBy}`)
  assert.match(report.evidence[0], /Wiki page: Volt\/Prime$/, `evidence was: ${report.evidence[0]}`)
})

test('TASK-160: Prime recipe parts match the Prime page, not a cosmetics page', () => {
  const routes = {
    v: { name: 'Volt Prime', category: 'warframes', sources: [] },
    b: { name: 'Volt Prime Chassis Blueprint', category: 'recipes', sources: [{ type: 'relic', text: 'Axi V8 — UNCOMMON', relic: 'Axi V8' }] },
  }
  const reports = auditItems({ appRoutes: routes, pages: [voltPrimePage, voltCosmeticsPage], redirects: {}, modules: {} })
  const report = reports.find((entry) => entry.name === 'Volt Prime Chassis Blueprint')
  assert.match(report.evidence[0], /Wiki page: Volt\/Prime$/, `evidence was: ${report.evidence[0]}`)
})

test('TASK-160: Prime items never fall back to a cosmetics catalog page', () => {
  const routes = { v: { name: 'Volt Prime', category: 'warframes', sources: [] } }
  const reports = auditItems({ appRoutes: routes, pages: [voltCosmeticsPage], redirects: {}, modules: {} })
  const report = reports.find((entry) => entry.name === 'Volt Prime')
  assert.equal(report.status, 'no_wiki_page', `status was: ${report.status} via ${report.matchedBy}`)
})

test('TASK-160: Completed and Blueprint headings are read as acquisition sections (Forma)', () => {
  const page = { title: 'Forma', wikitext: [
    'Forma is a resource used to polarize equipment.',
    '==Completed==',
    '* Daily Tribute has a chance of approximately 0.145% to reward a Forma.',
    '* Clan Weekly Initiatives tier 2 and tier 4 can reward Forma.',
    '* An Exilus Weapon Adapter can be purchased from the Market.',
    '==Blueprint==',
    '* The Forma Blueprint can be found as a mission reward.',
  ].join('\n') }
  const facts = extractWikiFacts(page, { name: 'Forma' }, {})
  assert.ok(facts.length > 0, 'no acquisition facts were extracted from the Completed/Blueprint sections')
  assert.ok(facts.some((fact) => /Daily Tribute/.test(fact.detail)), `facts were: ${facts.map((fact) => fact.detail).join(' | ').slice(0, 300)}`)
  assert.ok(facts.some((fact) => /Forma Blueprint/.test(fact.detail)), `facts were: ${facts.map((fact) => fact.detail).join(' | ').slice(0, 300)}`)
})

const normalizeTitle = (value) => String(value || '').trim().toLocaleLowerCase().replace(/\s+/g, ' ')

test('TASK-160: current wiki_store re-run of the affected Prime items and Forma', { skip: !fs.existsSync(PAGES_FILE) || !fs.existsSync(OLD_REPORT_FILE) }, async () => {
  const oldReport = JSON.parse(fs.readFileSync(OLD_REPORT_FILE, 'utf8'))
  const oldItems = oldReport.items || []
  const affected = []
  const seen = new Set()
  for (const item of oldItems) {
    const wikiPage = String(item.evidence?.[0] || '').replace(/^Wiki page: /, '')
    if (!/Prime/i.test(item.name) || !/skin|cosmetic/i.test(wikiPage)) continue
    if (seen.has(item.uniqueName)) continue
    seen.add(item.uniqueName)
    affected.push(item)
  }
  const warframeCount = affected.filter((item) => item.category === 'warframes').length
  console.log(`TASK-160 affected Prime items in old report: ${affected.length} (warframes: ${warframeCount}, other: ${affected.length - warframeCount})`)
  assert.ok(affected.length > 0, 'the old report has no Prime items matched to skin/cosmetics pages')

  const appRoutesAll = JSON.parse(fs.readFileSync(OLD_APP_ROUTES_FILE, 'utf8'))
  const appRoutes = {}
  for (const [uniqueName, item] of Object.entries(appRoutesAll)) {
    if (seen.has(uniqueName) || item.name === 'Forma') appRoutes[uniqueName] = item
  }

  const PART_TAIL_RE = /\s*(?:Chassis|Systems|Neuroptics|Harness|Wings|Barrel|Receiver|Blade|Hilt|Handle|Link|Stock|Boot|Grip|String|Guard|Lower Limb|Upper Limb|Head|Carapace|Cerebrum|Pouch|Disc|Stars|Fuselage|Engines|Engine|Sabot|Ornament)$/i
  const needed = new Set()
  const addTitle = (value) => {
    const key = normalizeTitle(value)
    if (!key) return
    needed.add(key)
    needed.add(key.replace(/\//g, ' '))
  }
  for (const name of [...affected.map((item) => item.name), 'Forma']) {
    const noBlueprint = name.replace(/\s+Blueprint$/i, '')
    const base = noBlueprint.replace(PART_TAIL_RE, '').replace(/\s*Prime\b/i, '').trim()
    addTitle(name)
    addTitle(noBlueprint)
    addTitle(noBlueprint.replace(PART_TAIL_RE, ''))
    if (base) {
      addTitle(`${base}/Prime`)
      addTitle(base)
      for (const suffix of ['Chassis', 'Systems', 'Neuroptics', 'Blueprint', 'Barrel', 'Receiver', 'Blade', 'Handle', 'Harness', 'Wings']) addTitle(`${base}/Prime/${suffix}`)
    }
  }

  const pages = []
  const lines = readline.createInterface({ input: fs.createReadStream(PAGES_FILE, 'utf8'), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line) continue
    let page
    try { page = JSON.parse(line) } catch { continue }
    const title = String(page.title || '')
    if (/skin|cosmetic/i.test(title) || needed.has(normalizeTitle(title))) pages.push(page)
  }
  console.log(`TASK-160 kept ${pages.length} of the wiki_store pages for the re-run`)

  const loadModule = (file) => { try { return JSON.parse(fs.readFileSync(path.join(MODULE_DIR, file), 'utf8')) } catch { return {} } }
  const modules = { voidData: loadModule('Module_Void_data.json'), baroData: loadModule('Module_Baro_data.json'), dropData: loadModule('Module_DropTables_data.json') }
  const redirects = (() => { try { return JSON.parse(fs.readFileSync(path.join(WIKI_DIR, 'redirects.json'), 'utf8')) } catch { return {} } })()

  const reports = auditItems({ appRoutes, pages, redirects, modules })
  const oldByName = new Map(affected.map((item) => [item.uniqueName, item]))

  const stillCosmetics = reports.filter((report) => {
    const wikiPage = String(report.evidence?.[0] || '').replace(/^Wiki page: /, '')
    return oldByName.has(report.uniqueName) && /skin|cosmetic/i.test(wikiPage)
  })
  assert.equal(stillCosmetics.length, 0, `still matched to skin/cosmetics pages (first 5): ${JSON.stringify(stillCosmetics.slice(0, 5).map((report) => ({ name: report.name, page: report.evidence?.[0] })))}`)

  const transitions = new Map()
  for (const report of reports) {
    if (!oldByName.has(report.uniqueName)) continue
    const key = `${oldByName.get(report.uniqueName).status} -> ${report.status}`
    const entry = transitions.get(key) || { count: 0, examples: [] }
    entry.count++
    if (entry.examples.length < 4) entry.examples.push(`${report.name} [${String(report.evidence?.[0] || '')}]`)
    transitions.set(key, entry)
  }
  console.log('TASK-160 old (2026-11-22 wiki) -> new (current wiki_store) verdict transitions for the affected items:')
  for (const [key, entry] of [...transitions.entries()].sort((a, b) => b[1].count - a[1].count)) {
    console.log(`  ${key}: ${entry.count} (e.g. ${entry.examples.join(' ; ')})`)
  }

  const formaReport = reports.find((report) => report.name === 'Forma')
  const formaPage = pages.find((page) => normalizeTitle(page.title) === 'forma')
  const formaOld = oldItems.find((item) => item.name === 'Forma')
  assert.ok(formaPage, 'the Forma page was not found in wiki_store/pages.jsonl')
  const formaFacts = extractWikiFacts(formaPage, { name: 'Forma' }, modules)
  assert.ok(formaFacts.some((fact) => /Daily Tribute/i.test(fact.detail)), `Forma facts (first 5): ${JSON.stringify(formaFacts.slice(0, 5).map((fact) => fact.detail))}`)
  console.log(`TASK-160 Forma: old status ${formaOld?.status}, new status ${formaReport?.status}, facts ${formaFacts.length} (Daily Tribute fact now read)`)
})

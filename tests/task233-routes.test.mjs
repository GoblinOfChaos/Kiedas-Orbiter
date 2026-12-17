import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate } from '../scripts/wiki-audit/make-verified-routes.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = path.join(ROOT, 'src-tauri/data/assets/data')
const FIXTURE = path.join(ROOT, 'tests/fixtures-task233/old-cosmetics-wiki-store-routes.json')

test('Part 1: 120 deleted wiki_store cosmetics routes are restored and not duplicated in hand-added', () => {
  const oldCosmetics = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  const cosmetics = JSON.parse(fs.readFileSync(path.join(DATA, 'verified-routes.cosmetics.json'), 'utf8'))
  const handAdded = JSON.parse(fs.readFileSync(path.join(DATA, 'verified-routes.hand-added.json'), 'utf8'))
  const merged = JSON.parse(fs.readFileSync(path.join(DATA, 'verified-routes.json'), 'utf8'))

  const missingFromCosmetics = Object.keys(oldCosmetics).filter((k) => !(k in cosmetics))
  assert.equal(missingFromCosmetics.length, 0, `missing from cosmetics (${missingFromCosmetics.length}), first 5: ${JSON.stringify(missingFromCosmetics.slice(0, 5))}`)
  assert.equal(Object.keys(cosmetics).length, 249, `expected 249 cosmetics entries, got ${Object.keys(cosmetics).length}`)

  const dupInHandAdded = Object.keys(oldCosmetics).filter((k) => k in handAdded)
  assert.equal(dupInHandAdded.length, 0, `still in hand-added (${dupInHandAdded.length}): ${JSON.stringify(dupInHandAdded)}`)

  const missingFromMerged = Object.keys(cosmetics).filter((k) => !(k in merged))
  assert.equal(missingFromMerged.length, 0, `missing from merged (${missingFromMerged.length}), first 5: ${JSON.stringify(missingFromMerged.slice(0, 5))}`)
})

test('Part 2: make-verified-routes generate() keeps cosmetics entries with source archive wiki_store', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task233-make-routes-'))
  const dataDir = path.join(tmp, 'data')
  fs.mkdirSync(dataDir, { recursive: true })

  const cosmeticEntry = {
    name: 'Test Wiki Store Cosmetic',
    routes: [{
      kind: 'vendor',
      text: 'Purchase from Test Vendor.',
      place: 'Test Vendor',
      source: {
        archive: 'wiki_store',
        page: 'Test Page',
        url: 'https://wiki.warframe.com/w/Test_Page',
        quote: 'Test quote',
      },
    }],
  }

  fs.writeFileSync(path.join(dataDir, 'verified-routes.resources.json'), '{}\n')
  fs.writeFileSync(path.join(dataDir, 'verified-routes.cosmetics.json'), JSON.stringify({ '/Lotus/Upgrades/Skins/Test/TestCosmetic': cosmeticEntry }, null, 1) + '\n')
  fs.writeFileSync(path.join(dataDir, 'verified-routes.other.json'), '{}\n')
  fs.writeFileSync(path.join(dataDir, 'verified-routes.hand-added.json'), '{}\n')

  const auditFile = path.join(tmp, 'audit-report.json')
  fs.writeFileSync(auditFile, JSON.stringify({ items: [] }))
  const pagesFile = path.join(tmp, 'pages.jsonl')
  fs.writeFileSync(pagesFile, '')
  const reportFile = path.join(tmp, 'wiki-routes-skipped.md')

  const res = generate({ auditFile, pagesFile, dataDir, reportFile, write: true })
  assert.ok('/Lotus/Upgrades/Skins/Test/TestCosmetic' in res.groups.cosmetics, 'cosmetics entry should survive in returned groups')

  const writtenCosmetics = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.cosmetics.json'), 'utf8'))
  assert.ok('/Lotus/Upgrades/Skins/Test/TestCosmetic' in writtenCosmetics, 'cosmetics entry should survive in written file')

  const writtenMerged = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.json'), 'utf8'))
  assert.ok('/Lotus/Upgrades/Skins/Test/TestCosmetic' in writtenMerged, 'cosmetics entry should survive in merged file')
})

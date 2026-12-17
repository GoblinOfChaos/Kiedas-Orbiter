import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const haveRealData = fs.existsSync(path.join(DEFAULT_DATA_DIR, 'export'))
const flat = (rows) => (rows || []).flatMap((x) => (x?.sources ? flat(x.sources) : [x]))

test('acquisitionData.js Baro Ki\'Teer lines have no "for and ."', () => {
  const srcPath = path.resolve('src/lib/acquisitionData.js')
  const lines = fs.readFileSync(srcPath, 'utf8').split(/\r?\n/)

  const forAndErrors = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.includes("Baro Ki'Teer") && line.includes('for and .')) {
      forAndErrors.push({ line: i + 1, text: line.trim() })
    }
  }
  assert.equal(
    forAndErrors.length,
    0,
    `Found Baro lines with "for and .", first 5: ${JSON.stringify(forAndErrors.slice(0, 5))}`,
  )
})

test('Drawer shows Credit and Ducat price for Primed Flow, Combo Fury, and Prisma Shade', { skip: !haveRealData }, async () => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
  const ix = buildAllAcquisitionIndexes(harness.exportsBundle)
  const di = buildDropIndex(harness.exportsBundle)
  const overrides = JSON.parse(fs.readFileSync(path.resolve('src-tauri/data/assets/data/acquisition_overrides.json'), 'utf8'))

  const { discoverSubjects } = await import('../../scripts/item-completeness.mjs')
  const subjects = discoverSubjects(harness)
  const findSubject = (name) => subjects.find((s) => s.name.toLowerCase() === name.toLowerCase())

  const checkItem = (name, expectedCredits, expectedDucats) => {
    const subj = findSubject(name)
    assert.ok(subj, `Subject not found in real data: ${name}`)
    const r = getAcquisitionInfo(
      subj.uniqueName,
      subj.name,
      di,
      overrides,
      ix.recipeResultIndex,
      ix.marketIndex,
      ix.bundleIndex,
      ix.syndicateIndex,
      ix.wikiSigilIndex,
      ix.wikiVendorIndex,
      ix.wikiTennoGenIndex,
      ix.wikiBaroIndex,
      ix.exportVendorIndex,
      ix.alwaysAvailableIndex,
      ix.glyphSupplementIndex,
      ix.wikiBlueprintIndex,
      ix.wikiResearchIndex,
      ix.relicStateIndex,
      ix.wikiResourceIndex,
      ix.wikiPageAcquisitionIndex,
      ix.wikiAcquisitionStatusIndex,
      ix.exaltedWeaponIndex,
      ix.exportComponentIndex,
    )
    const text = flat(r.sources).map((x) => String(x?.text || '')).join(' | ')
    if (expectedDucats === null) {
      assert.match(text, new RegExp(`for ${expectedCredits}\\s+Credit${expectedCredits === '1' ? '' : 's'}\\b`, 'i'), `${name} drawer missing credits-only price: ${JSON.stringify(r.sources)}`)
      assert.doesNotMatch(text, /0\s+Ducats/i)
    } else {
      assert.match(text, new RegExp(`${expectedCredits}\\s+Credits`, 'i'), `${name} drawer missing Credits: ${JSON.stringify(r.sources)}`)
      assert.match(text, new RegExp(`${expectedDucats}\\s+(?:Orokin\\s+)?Ducats`, 'i'), `${name} drawer missing Ducats: ${JSON.stringify(r.sources)}`)
    }
  }

  checkItem('Primed Flow', '110,000', '350')
  checkItem('Combo Fury', '115,000', '300')
  checkItem('Split Flights', '200,000', '300')
  checkItem('Prisma Veritux', '150,000', '550')
  checkItem('Prisma Shade', '300,000', '500')
  checkItem('Primed Reach', '220,000', '300')
  checkItem('Primed Continuity', '100,000', '350')
  checkItem('Peculiar Audience', '200,000', '250')
  checkItem('Primed Chamber', '1,000,000', '2,?995')
  checkItem('Primed Bane of Corpus', '140,000', '400')
  checkItem("Ki'Teer Shoulder Plates", '110,000', '350')
  checkItem("Ki'Teer Syandana", '500,000', '500')
  checkItem("Baro Ki'Teer Glyph", '50,000', '80')
  checkItem('Axi A2 Intact', '45,000', '50')
  checkItem('Primed Bane of The Murmur', '130,000', '375')
  checkItem('1999 Drippy Glyph', '1', null)
  checkItem('Community Clem Comic Glyph', '1', null)
  checkItem('Lunar Renewal Horse Emblem', '1', null)
  checkItem("Ki'Teer Presence", '1,000,000', null)
})

test('All Baro Ki\'Teer sale text in acquisitionData, wiki-master-acquisitions, and wiki-verified-all-acquisitions has Credit and Ducat prices', async () => {
  const { WARFRAME_ACQUISITIONS } = await import('../../src/lib/acquisitionData.js')
  const master = JSON.parse(fs.readFileSync(path.resolve('src-tauri/data/assets/data/wiki-master-acquisitions.json'), 'utf8'))
  const verified = JSON.parse(fs.readFileSync(path.resolve('src-tauri/data/assets/data/wiki-verified-all-acquisitions.json'), 'utf8'))

  const EXCEPTIONS = new Map([
    ['inaros', 'Quest: Sands of Inaros (Baro Ki\'Teer) — quest acquisition, not a Baro Ki\'Teer sale price'],
  ])

  const hasCredits = (s) => /[\d,]+\s+Credits/i.test(s)
  const hasDucats = (s) => /[\d,]+\s+(?:Orokin\s+)?Ducats/i.test(s)
  const isBaroSaleText = (key, s) => {
    if (typeof s !== 'string' || !/Baro Ki'Teer/i.test(s)) return false
    if (EXCEPTIONS.has(key)) return false
    return true
  }

  const missing = []
  for (const [key, entry] of Object.entries(WARFRAME_ACQUISITIONS)) {
    if (!entry || typeof entry !== 'object') continue
    for (const [field, val] of Object.entries(entry)) {
      if (isBaroSaleText(key, val) && (!hasCredits(val) || !hasDucats(val))) {
        missing.push({ file: 'acquisitionData.js', key, field, text: val.slice(0, 120) })
      }
    }
  }
  for (const [key, entry] of Object.entries(master)) {
    if (!entry || typeof entry !== 'object') continue
    for (const [field, val] of Object.entries(entry)) {
      if (isBaroSaleText(key, val) && (!hasCredits(val) || !hasDucats(val))) {
        missing.push({ file: 'wiki-master-acquisitions.json', key, field, text: val.slice(0, 120) })
      }
    }
  }
  for (const [key, val] of Object.entries(verified)) {
    if (isBaroSaleText(key, val) && (!hasCredits(val) || !hasDucats(val))) {
      missing.push({ file: 'wiki-verified-all-acquisitions.json', key, field: '', text: val.slice(0, 120) })
    }
  }

  assert.equal(
    missing.length,
    0,
    `Found ${missing.length} Baro Ki'Teer entries missing Credits or Ducats, first 5: ${JSON.stringify(missing.slice(0, 5))}`,
  )
})

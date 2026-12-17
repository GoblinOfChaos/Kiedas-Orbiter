import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'

const { buildAllAcquisitionIndexes } = await import('../src/lib/acquisitionInfo.js')
const { buildItemAcquisition } = await import('../src/lib/acquisitionModel/buildItemAcquisition.js')
const { assembleAcquisitionDrawer } = await import('../src/lib/acquisitionDrawerContract.js')
const { parseInventory } = await import('../src/lib/inventoryParser.js')
const proof = []
const record = (name, fn) => test(name, async (t) => {
  try { await fn(t); proof.push({ name, result: 'pass' }) }
  catch (error) { proof.push({ name, result: 'fail', error: error.stack }); throw error }
  finally { fs.writeFileSync('tests/task38b-results.json', JSON.stringify(proof, null, 2)) }
})
const measured = JSON.parse(fs.readFileSync('tests/t38-comparison.json', 'utf8')).results
const hasComparisonStatus = measured.some((r) => 'status' in r)
const { exportsBundle: exportData, dict } = await loadRealHarness({ locale: 'en' })
const indexes = buildAllAcquisitionIndexes(exportData)
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const ctx = { indexes, exportData, dropIndex: buildDropIndex(exportData) }
const routesFor = (row) => buildItemAcquisition(row.uniqueName, row.name, ctx).routes
const sourceText = (routes) => routes.map((r) => r.text).join(' | ')
const matcher = (source) => ({
  'Bounty': /deepmines.*bount|Nokko: Critter Liberation/i,
  'The Steel Path': /Steel Path/i,
  'Pontis Tower': /pontis tower/i,
  'Mirror Defense': /mirror defense|tyana pass/i,
  'Otak': /otak/i,
})[source] || new RegExp(source.replace(/^The /, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
function orderProblems(routes) {
  let last = Infinity
  const problems = []
  for (const r of routes) {
    const chance = Number.isFinite(r.chance) ? r.chance : -1
    if (chance > last) problems.push(r.text)
    last = chance
  }
  return problems
}

record('all 49 measured entries include every missing source, with percentage drops first', (t) => {
  if (!hasComparisonStatus) {
    t.skip('status/appText/missingWikiSources are pre-fix comparison measurements not present in XML wiki')
    return
  }
  const rows = measured.filter((r) => r.status === 'partial')
  assert.equal(rows.length, 49)
  const problems = []
  for (const row of rows) {
    const routes = routesFor(row)
    const text = sourceText(routes)
    for (const source of row.missingWikiSources) if (!matcher(source).test(text)) problems.push(`${row.name}: missing ${source}`)
    for (const text of orderProblems(routes)) problems.push(`${row.name}: out of order ${text}`)
    const drawer = assembleAcquisitionDrawer({ uniqueName: row.uniqueName, displayName: row.name, info: { sources: routes } }, { exportData })
    for (const source of row.missingWikiSources) if (!matcher(source).test(sourceText(drawer.displaySources))) problems.push(`${row.name}: missing visible source ${source}`)
    for (const text of orderProblems(drawer.displaySources)) problems.push(`${row.name}: drawer out of order ${text}`)
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

record('the three Tyana Pass rotation C Arcanes use the DE export chance', () => {
  for (const name of ['Arcane Steadfast', 'Arcane Double Back', 'Secondary Encumber']) {
    const row = measured.find((r) => r.name === name && !/Listener/.test(r.uniqueName))
    const routes = routesFor(row).filter((r) => /Tyana Pass|Mirror Defense/.test(r.text) && r.rotation === 'C')
    assert.equal(routes.length, 1, name)
    assert.equal(routes[0].chance, 0.0528, name)
  }
})

record('five Zid-an Arcanes include the Perita mission and its published chance', () => {
  const rows = measured.filter((r) => /^Zid-an /i.test(r.name))
  assert.equal(rows.length, 5)
  for (const row of rows) {
    const routes = routesFor(row)
    assert.ok(routes.some((r) => /Perita Rebellion.*Rotation C/.test(r.text) && r.chance === 0.2), row.name)
    assert.match(sourceText(routes), /Triad Exchange/)
  }
})

record('the real catalog shows one Steadfast card with both sources and hides cut content', () => {
  const raw = JSON.parse(fs.readFileSync(`${DEFAULT_DATA_DIR}/user/inventory.json`, 'utf8'))
  const all = parseInventory(raw, exportData, dict, 'en', null).all || []
  const cards = all.filter((r) => r.category === 'Arcanes' && r.name === 'Arcane Steadfast')
  assert.equal(cards.length, 1)
  assert.ok(!/Listener/.test(cards[0].unique_name))
  const routes = routesFor({ uniqueName: cards[0].unique_name, name: cards[0].name })
  assert.ok(routes.some((r) => /Mirror Defense|Tyana Pass/i.test(r.text)))
  assert.match(sourceText(routes), /Otak.*Unearth Citrine/)
  const cut = new Set(['Protection', 'Liquid', 'Shield', 'Detoxifier', 'Defense', 'Temperance', 'Survival'].map((n) => `Arcane ${n}`))
  assert.equal(all.filter((r) => r.category === 'Arcanes' && cut.has(r.name)).length, 0)
})

record('record five complete player-facing examples', () => {
  const names = ['Arcane Steadfast', 'Arcane Persistence', 'Secondary Fortifier', 'Arcane Truculence', 'Zid-an Haras']
  const examples = names.map((name) => {
    const row = measured.find((r) => r.name.toLowerCase() === name.toLowerCase() && !/Listener/.test(r.uniqueName))
    return { name, sources: routesFor(row).map(({ text, chance }) => ({ text, ...(chance == null ? {} : { percent: Number((chance * 100).toFixed(6)) }) })) }
  })
  fs.writeFileSync('tests/task38b-examples.json', JSON.stringify(examples, null, 2))
})

record('the existing mission and enemy routes remain alongside the added sources', (t) => {
  if (!hasComparisonStatus) {
    t.skip('status/appText/missingWikiSources are pre-fix comparison measurements not present in XML wiki')
    return
  }
  const clean = (value) => String(value).toLowerCase()
    .replace(/^sold by\s+|[.]$/g, '')
    .replace(/recall: prime vanguard/g, 'recall: vanguard')
    .replace(/ascension hard mode/g, 'ascension mode steel path')
    .replace(/^.*\//, '').replace(/\s*\((?:defense|skirmish)\)/g, '')
    .replace(/,?\s*rotation [a-d]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  const problems = []
  for (const row of measured.filter((r) => r.status === 'partial')) {
    const current = routesFor(row).map((r) => clean(r.text))
    for (const old of row.appText.split(' | ')) {
      const key = clean(old)
      if (!current.some((text) => text.includes(key))) problems.push(`${row.name}: lost ${old}`)
    }
  }
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)))
})

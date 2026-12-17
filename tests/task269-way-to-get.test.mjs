import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../scripts/lib/real-data-harness.mjs'
const builder = await import('../scripts/build-wiki-resource-sources.mjs')
const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')

const evidence = JSON.parse(fs.readFileSync(new URL('../evidence/task269/wiki_pages.json', import.meta.url), 'utf8'))
const pages = new Map(Object.entries(evidence).map(([title, wikitext]) => [title, { title, ns: 0, wikitext }]))
const generated = builder.buildWikiArcaneAcquisitions(pages)
const { exportsBundle } = await loadRealHarness({ locale: 'en' })
const official = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'export/de/ExportRelicArcane_en.json'), 'utf8')).ExportRelicArcane
const indexes = buildAllAcquisitionIndexes({ ...exportsBundle, WikiPageAcquisition: { ...exportsBundle.WikiPageAcquisition, ...generated } })
const drops = buildDropIndex(exportsBundle)
function info(uniqueName, name) {
  return getAcquisitionInfo(uniqueName, name, drops, exportsBundle.AcquisitionOverrides || {}, indexes.recipeResultIndex,
    indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex, indexes.wikiSigilIndex, indexes.wikiVendorIndex,
    indexes.wikiTennoGenIndex, indexes.wikiBaroIndex, indexes.exportVendorIndex, indexes.alwaysAvailableIndex,
    indexes.glyphSupplementIndex, indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
    indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
    indexes.exaltedWeaponIndex, indexes.exportComponentIndex)
}

for (const [name] of pages) {
  if (name === 'Laika' || name === 'Arcane Persistence') continue
  test(`${name}: saved wiki supplies a readable way-to-get line with real game identity`, () => {
    const item = official.find(item => item.name === name)
    assert.ok(item, `${name}: absent from official arcane export`)
    assert.ok(generated[name.toLowerCase()]?.sources?.some(row => row.text?.trim()), `${name}: builder missed saved acquisition text`)
    const result = info(item.uniqueName, name)
    assert.ok(result.sources.some(row => row.type !== 'unresearched' && row.text?.trim()), `${name}: no readable acquisition row`)
    for (const row of generated[name.toLowerCase()].sources) assert.doesNotMatch(row.text, /\{\{|\[\[|\|/)
  })
}

test('Laika page describes the character, not how to obtain the skin', () => {
  assert.match(evidence.Laika, /functioning as \[\[Navigation\]\]/)
  assert.doesNotMatch(evidence.Laika, /\{\{Acquisition|==Acquisition==|Hound Skin/)
  assert.equal(generated.laika, undefined)
  const result = info('/Lotus/Types/Game/MoaPets/BryskoHoundSkin', 'Laika Hound Skin')
  assert.ok(result.sources.every(row => /Included with owning Brysko/.test(row.text)), 'Laika Hound Skin comes with the Brysko frame, not sold in the Market')
})

test('rule is based on ArcaneBox, preserves prices, and excludes notes and commented templates', () => {
  assert.equal(typeof builder.buildWikiArcaneAcquisitions, 'function')
  const renamed = new Map([['Future enhancement', { ns: 0, wikitext: evidence['Arcane Rapport'] }]])
  const result = builder.buildWikiArcaneAcquisitions(renamed)
  assert.match(result['future enhancement'].sources[0].text, /Catulast.*Rank 4.*5,500 Standing/)
  assert.match(generated['arcane barricade'].sources[0].text, /The Hokra Brothers.*Steel Path.*Tau System/)
  assert.match(generated['secondary dauntless'].sources.map(row => row.text).join(' '), /Helamek.*5,000 Standing/)
  assert.doesNotMatch(generated['arcane thermodynamic'].sources.map(row => row.text).join(' '), /Universal|Introduced/)
})

test('existing builder command writes page acquisition data and preserves unrelated saved entries', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task269-'))
  fs.mkdirSync(path.join(root, 'wiki_store'))
  fs.writeFileSync(path.join(root, 'wiki_store/pages.jsonl'), [...pages.values()].map(page => JSON.stringify(page)).join('\n'))
  fs.writeFileSync(path.join(root, 'wiki-resource-sources.json'), '{}')
  fs.writeFileSync(path.join(root, 'wiki-page-acquisition.json'), JSON.stringify({ untouched: { text: 'Keep this saved route.' } }))
  execFileSync(process.execPath, ['scripts/build-wiki-resource-sources.mjs'], { env: { ...process.env, WIKI_ROOT: root, OUT_DIR: root } })
  const output = JSON.parse(fs.readFileSync(path.join(root, 'wiki-page-acquisition.json'), 'utf8'))
  assert.equal(output.untouched.text, 'Keep this saved route.')
  for (const name of Object.keys(generated)) assert.ok(output[name]?.sources?.some(row => row.text?.trim()), name)
  assert.ok(output['arcane barricade']?.sources?.length)
})

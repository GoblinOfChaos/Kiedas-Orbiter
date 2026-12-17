import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import readline from 'node:readline'
import { spawnSync } from 'node:child_process'

test('XML resource inputs preserve raw page text without old snapshots', { skip: !fs.existsSync('/home/jedwards/kiedas-orbiter/wiki_store/pages.jsonl') && 'XML wiki pages are missing' }, async () => {
  const { loadXmlResourceInputs, resourceInputsFromPages, rawSections } = await import('../scripts/lib/xml-resource-inputs.mjs')
  const { pagesData } = await loadXmlResourceInputs()
  assert.ok(pagesData.pages.Forma)
  assert.match(pagesData.pages.Forma.wikitext, /\{\{ResourceInfobox/)
  const raw = '{{ResourceInfobox}}\n==Acquisition==\n*[[Market]] {{pc|20}}\n==Notes==\nNothing'
  const fixture = resourceInputsFromPages(new Map([['Example', { ns: 0, timestamp: '2026-12-01', wikitext: raw }]]))
  assert.equal(fixture.pagesData.pages.Example.wikitext, raw)
  assert.equal(rawSections(raw)[0].text, '\n*[[Market]] {{pc|20}}\n')
  const { buildT38ComparisonFromXml: buildT38Comparison } = await import('../scripts/build-t38-comparison-from-xml.mjs')
  const rebuilt = await buildT38Comparison()
  assert.ok(rebuilt.results.length > 150)
  assert.equal(rebuilt.gaps.length, 0)
  assert.match(rebuilt.results.find(row => row.name === 'Arcane Steadfast').wikiText, /5\.1%/)
  assert.match(rebuilt.results.find(row => row.name === 'Pax Charge').wikiText, /Rude Zuud/)
  assert.ok(rebuilt.results.every(row => !Object.hasOwn(row, 'appText') && !Object.hasOwn(row, 'status')))
})

test('resource builder protects saved tables until offline expansion exists', { skip: !fs.existsSync('/home/jedwards/kiedas-orbiter/wiki_store/pages.jsonl') && 'XML wiki pages are missing' }, () => {
  const file = 'src-tauri/data/assets/data/wiki-resource-sources.json'
  const before = fs.readFileSync(file, 'utf8')
  const run = spawnSync(process.execPath, ['scripts/build-wiki-resource-sources.mjs'], { encoding: 'utf8' })
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /unexpanded DropLocations/)
  assert.equal(fs.readFileSync(file, 'utf8'), before)
})

// Old files are opened ONLY for the comparison explicitly requested by the card.
// Production readers and the farming/Arcane checks never use them.

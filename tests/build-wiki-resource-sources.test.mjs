import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

test('rebuilds XML text while preserving old drop tables and missing pages', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'resource-sources-'))
  const wikiDir = path.join(root, 'wiki_store')
  const outDir = path.join(root, 'output')
  fs.mkdirSync(wikiDir, { recursive: true })
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(wikiDir, 'pages.jsonl'), JSON.stringify({ title: 'Sample', ns: 0, wikitext: '{{ResourceInfobox}}\nSample is found in a new place.\n==Sources==\nObtained from a new source.\n{{DropLocations}}' }) + '\n')
  const old = {
    sample: { name: 'Sample', foundText: 'Old text.', drops: [{ source: 'Old mission', chance: 0.1 }], otherSections: [{ heading: 'Mission Drop Tables', text: 'Old mission table' }, { heading: 'Enemy Drop Tables', text: 'Old enemy table' }, { heading: 'Sources', text: 'Old source' }] },
    missing: { name: 'Missing', drops: [{ source: 'Old enemy' }], otherSections: [] },
  }
  const output = path.join(outDir, 'wiki-resource-sources.json')
  fs.writeFileSync(output, JSON.stringify(old))
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'build-wiki-resource-sources.mjs')
  const stdout = execFileSync('node', [script], { env: { ...process.env, WIKI_ROOT: root, OUT_DIR: outDir }, encoding: 'utf8' })
  const result = JSON.parse(fs.readFileSync(output, 'utf8'))
  assert.match(result.sample.foundText, /new place/)
  assert.ok(result.sample.otherSections.some(section => section.text.includes('new source')))
  assert.deepEqual(result.sample.drops, old.sample.drops)
  for (const section of old.sample.otherSections.slice(0, 2)) assert.ok(result.sample.otherSections.some(item => item.heading === section.heading && item.text === section.text))
  assert.deepEqual(result.missing, old.missing)
  assert.match(stdout, /1 rebuilt, 1 kept entirely, 1 .*drop tables carried forward/)
})

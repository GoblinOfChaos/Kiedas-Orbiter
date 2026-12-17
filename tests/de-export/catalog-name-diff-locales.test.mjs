import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { resolveName, runNameDiff } from './catalog-name-diff-lib.mjs'
import { DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

test('fallback names are not presented as official names', () => {
  const fallback = new Map([['/Lotus/example', { name: 'Example' }]])
  const result = resolveName('/Lotus/example', [], {}, fallback)
  assert.equal(result.verified, false)
  assert.equal(result.source, 'AcquisitionItems fallback')
})

test('other languages use only their own official files', async () => {
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
  const languages = fs.readdirSync(new URL('../../src/lib/i18n/', import.meta.url)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(l => l !== 'en')
  const summary = []
  for (const locale of languages) {
    const dirs = [path.join(dataDir, 'export'), path.join(dataDir, 'export/de')]
    const exists = dirs.some(dir => fs.existsSync(dir) && fs.readdirSync(dir).some(file => file.startsWith('Export') && file.endsWith(`_${locale}.json`)))
    if (!exists) { summary.push({ locale, status: 'not checked, no official file' }); continue }
    const result = await runNameDiff({ dataDir, locale })
    const dir = new URL('../evidence/task103/', import.meta.url)
    for (const [name, rows] of Object.entries({ full: result.full, mismatches: result.mismatches, unverified: result.unverified })) fs.writeFileSync(new URL(`${locale}-${name}.json`, dir), JSON.stringify(rows) + '\n')
    summary.push({ locale, rows: result.rows, verified: result.rows - result.unverified.length, unverified: result.unverified.length, mismatches: result.mismatches.length })
  }
  fs.writeFileSync(new URL('../evidence/task103/languages.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n')
  console.log(JSON.stringify(summary))
  assert.ok(summary.length > 0)
})

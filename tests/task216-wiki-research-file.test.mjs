import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import '../scripts/lib/real-data-harness.mjs'

const jsonPath = new URL('../src-tauri/data/assets/data/wiki-research-table.json', import.meta.url)
const codePath = new URL('../src/lib/acquisitionData.js', import.meta.url)

test('lab research entries live in their own data file, not in the code file', () => {
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  assert.equal(Object.keys(data).length, 188)
  const code = fs.readFileSync(codePath, 'utf8')
  assert.ok(!/export const WIKI_RESEARCH = \{/.test(code), 'the table must not be typed into the code file')
  assert.ok(code.includes('wiki-research-table.json'), 'the code file must read the data file')
})

test('the app serves every saved lab research entry unchanged', async () => {
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  const mod = await import('../src/lib/acquisitionData.js')
  assert.deepEqual(mod.WIKI_RESEARCH, data)
})

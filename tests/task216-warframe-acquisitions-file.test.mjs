import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import '../scripts/lib/real-data-harness.mjs'

const jsonPath = new URL('../src-tauri/data/assets/data/warframe-acquisitions.json', import.meta.url)
const codePath = new URL('../src/lib/acquisitionData.js', import.meta.url)

test('Warframe source places live in their own data file, not in the code file', () => {
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  assert.equal(Object.keys(data).length, 1773)
  const code = fs.readFileSync(codePath, 'utf8')
  assert.ok(!/export const WARFRAME_ACQUISITIONS = \{/.test(code), 'the table must not be typed into the code file')
  assert.ok(code.includes('warframe-acquisitions.json'), 'the code file must read the data file')
})

test('every saved entry is served by the app, and the Forma text is the current one', async () => {
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  const mod = await import('../src/lib/acquisitionData.js')
  assert.deepEqual(Object.keys(mod.WARFRAME_ACQUISITIONS).sort(), Object.keys(data).sort())
  assert.match(mod.WARFRAME_ACQUISITIONS.forma.general, /Acrithis/)
  assert.equal(mod.WARFRAME_ACQUISITIONS.forma.general, mod.WARFRAME_ACQUISITIONS.forma.blueprint)
  // the app's copy must be separate: cleaning it up must not touch the saved data
  assert.notEqual(mod.WARFRAME_ACQUISITIONS['prisma shade'], data['prisma shade'])
})

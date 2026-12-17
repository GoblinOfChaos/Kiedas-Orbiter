import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import '../scripts/lib/real-data-harness.mjs'

const jsonPath = new URL('../src-tauri/data/assets/data/resource-locations.json', import.meta.url)
const codePath = new URL('../src/lib/acquisitionData.js', import.meta.url)

test('resource places live in their own data file, not in the code file', () => {
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  assert.equal(Object.keys(data).length, 484)
  const code = fs.readFileSync(codePath, 'utf8')
  assert.ok(!/export const RESOURCE_LOCATIONS = \{\s*(\/\/|")/.test(code), 'the table must not be typed into the code file')
  assert.ok(code.includes('resource-locations.json'), 'the code file must read the data file')
})

test('every saved entry is served by the app, after the usual clean-up', async () => {
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  const mod = await import('../src/lib/acquisitionData.js')
  assert.deepEqual(Object.keys(mod.RESOURCE_LOCATIONS).sort(), Object.keys(data).sort())
  assert.equal(mod.getResourceLocation('Mote Prism', null), mod.RESOURCE_LOCATIONS['mote prism'])
  assert.match(mod.getResourceLocation('Prisma Shade', null), /Baro Ki'Teer/)
})

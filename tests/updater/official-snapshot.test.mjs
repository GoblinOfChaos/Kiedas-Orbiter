import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { listIndex, parseIndex, takeSnapshot } from '../../scripts/updater/official-snapshot.mjs'

const INDEX = 'ExportWeapons_en.json!00_a\nExportBrandNew_en.json!00_b\nExportManifest.json!00_c\n'
const json = () => Buffer.from('{"x":[]}')
const exists = (p) => access(p).then(() => true, () => false)
const tmp = () => mkdtemp(join(tmpdir(), 'snap-'))

test('lists every index line, including unknown kinds', () => {
  assert.deepEqual(listIndex(INDEX).map(e => e.category), ['ExportWeapons', 'ExportBrandNew', 'ExportManifest'])
  assert.deepEqual(listIndex(INDEX)[0], { fileName: 'ExportWeapons_en.json!00_a', category: 'ExportWeapons', locale: 'en', hash: '00_a' })
  assert.equal(listIndex(INDEX)[2].locale, '')
})

test('old parseIndex shape is kept', () => {
  assert.equal(parseIndex(INDEX).ExportWeapons.suffix, '00_a')
})

test('takes every file the index names, including unknown ones', async () => {
  const outDir = join(await tmp(), 'sample')
  const snap = await takeSnapshot({ outDir, indexText: INDEX, fetchBytes: async () => json(), takenAt: '2026-12-16' })
  assert.equal(snap.files.length, 3)
  assert.deepEqual(snap.files.map(f => f.category), ['ExportWeapons', 'ExportBrandNew', 'ExportManifest'])
  assert.ok(await exists(join(outDir, 'ExportBrandNew_en.json')))
  assert.ok(await exists(join(outDir, 'ExportManifest.json')))
  assert.ok(await exists(join(outDir, 'snapshot.json')))
  assert.equal(await readFile(join(outDir, 'index.txt'), 'utf8'), INDEX)
})

test('escapes ! in the address', async () => {
  const urls = []
  await takeSnapshot({ outDir: join(await tmp(), 's'), indexText: INDEX, fetchBytes: async (u) => { urls.push(u); return json() }, takenAt: 'x' })
  assert.ok(urls[0].endsWith('/ExportWeapons_en.json%2100_a'), urls[0])
})

test('all or nothing when one download fails', async () => {
  const outDir = join(await tmp(), 's')
  let n = 0
  await assert.rejects(takeSnapshot({ outDir, indexText: INDEX, fetchBytes: async () => { if (++n === 2) throw new Error('boom'); return json() }, takenAt: 'x' }))
  assert.equal(await exists(join(outDir, 'snapshot.json')), false)
  assert.equal(await exists(outDir), false)
})

test('rejects a non-JSON answer', async () => {
  const outDir = join(await tmp(), 's')
  await assert.rejects(takeSnapshot({ outDir, indexText: INDEX, fetchBytes: async () => Buffer.from('<html>'), takenAt: 'x' }))
  assert.equal(await exists(join(outDir, 'snapshot.json')), false)
})

test('sha256 matches the saved bytes', async () => {
  const outDir = join(await tmp(), 's')
  const snap = await takeSnapshot({ outDir, indexText: INDEX, fetchBytes: async () => json(), takenAt: 'x' })
  const saved = await readFile(join(outDir, 'ExportWeapons_en.json'))
  assert.equal(snap.files[0].sha256, createHash('sha256').update(saved).digest('hex'))
})

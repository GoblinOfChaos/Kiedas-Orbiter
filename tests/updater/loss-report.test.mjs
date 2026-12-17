import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readOfficialEntries, readAppKeys, readHiddenKeys, compare, diffSamples } from '../../scripts/updater/loss-report.mjs'

const dir = () => mkdtemp(join(tmpdir(), 'loss-'))
const put = (d, name, value) => writeFile(join(d, name), typeof value === 'string' ? value : JSON.stringify(value))
const W = (n) => ({ uniqueName: `/Lotus/A/B/W${n}` })

test('counts every list in a file', async () => {
  const d = await dir()
  await put(d, 'ExportWeapons_en.json', { ExportWeapons: [W(1)], ExportRailjackWeapons: [W(2)] })
  assert.equal((await readOfficialEntries(d)).get('ExportWeapons').size, 2)
})

test('reads unknown categories', async () => {
  const d = await dir()
  await put(d, 'ExportBrandNew_en.json', { ExportBrandNew: [{ uniqueName: '/Lotus/New/Thing' }] })
  assert.equal((await readOfficialEntries(d)).get('ExportBrandNew').size, 1)
})

test('survives control characters', async () => {
  const d = await dir()
  await put(d, 'ExportWeapons_en.json', '{"ExportWeapons":[{"uniqueName":"/Lotus/A/B/W1","name":"Bad\u0001Name"}]}')
  assert.equal((await readOfficialEntries(d)).get('ExportWeapons').size, 1)
})

test('ignores the sample bookkeeping files', async () => {
  const d = await dir()
  await put(d, 'ExportWeapons_en.json', { ExportWeapons: [W(1)] })
  await put(d, 'snapshot.json', { files: [{ uniqueName: 'not-an-entry' }] })
  assert.deepEqual([...(await readOfficialEntries(d)).keys()], ['ExportWeapons'])
})

test('finds what the app lacks', async () => {
  const off = await dir(); const app = await dir()
  await put(off, 'ExportWeapons_en.json', { ExportWeapons: [W(1), W(2), W(3)] })
  await put(app, 'ExportWeapons.json', { '/Lotus/A/B/W1': {}, '/Lotus/A/B/W2': {} })
  await mkdir(join(app, 'de'))
  await put(join(app, 'de'), 'ExportWeapons_en.json', { ExportWeapons: [W(3)] }) // official copy the screens do not read
  const r = compare(await readOfficialEntries(off), await readAppKeys(app))
  assert.deepEqual(r.totals, { official: 3, inApp: 2, missing: 1, hidden: 0 })
  assert.deepEqual(r.perCategory.ExportWeapons.missing, ['/Lotus/A/B/W3'])
  assert.equal(r.missingByFamily['/lotus/a/b'], 1)
})

test('reads app lists stored as plain lists too', async () => {
  const app = await dir()
  await put(app, 'WFCD_Primary.json', [W(7)])
  assert.ok((await readAppKeys(app)).has('/Lotus/A/B/W7'))
})

test('picture list is reported but kept out of item totals', async () => {
  const off = await dir(); const app = await dir()
  await put(off, 'ExportManifest.json', { Manifest: [{ uniqueName: '/Lotus/Pic/1' }] })
  const r = compare(await readOfficialEntries(off), await readAppKeys(app))
  assert.deepEqual(r.totals, { official: 0, inApp: 0, missing: 0, hidden: 0 })
  assert.equal(r.perCategory.ExportManifest.official, 1)
})

test('diff marks new entries the app lacks', async () => {
  const oldD = await dir(); const newD = await dir(); const app = await dir()
  await put(oldD, 'ExportWeapons_en.json', { ExportWeapons: [W(1), W(9)] })
  await put(newD, 'ExportWeapons_en.json', { ExportWeapons: [W(1), W(3)] })
  await put(app, 'ExportWeapons.json', { '/Lotus/A/B/W1': {} })
  const d = diffSamples(await readOfficialEntries(oldD), await readOfficialEntries(newD), await readAppKeys(app))
  assert.deepEqual(d.added, [{ category: 'ExportWeapons', uniqueName: '/Lotus/A/B/W3', inApp: false }])
  assert.deepEqual(d.removed, [{ category: 'ExportWeapons', uniqueName: '/Lotus/A/B/W9' }])
})

test('a kind of file present in only one sample is listed, not counted as new', async () => {
  const oldD = await dir(); const newD = await dir(); const app = await dir()
  await put(oldD, 'ExportWeapons_en.json', { ExportWeapons: [W(1)] })
  await put(newD, 'ExportWeapons_en.json', { ExportWeapons: [W(1)] })
  await put(newD, 'ExportManifest.json', { Manifest: [{ uniqueName: '/Lotus/Pic/1' }] })
  const d = diffSamples(await readOfficialEntries(oldD), await readOfficialEntries(newD), await readAppKeys(app))
  assert.deepEqual(d.added, [])
  assert.deepEqual(d.onlyInOneSample, [{ category: 'ExportManifest', in: 'new', entries: 1 }])
})

test('items hidden on purpose are counted as hidden, never as missing', async () => {
  const off = await dir(); const app = await dir()
  await put(off, 'ExportWeapons_en.json', { ExportWeapons: [W(1), W(2)] })
  await put(app, 'ExportWeapons.json', { '/Lotus/A/B/W1': {} })
  const r = compare(await readOfficialEntries(off), await readAppKeys(app), new Set(['/lotus/a/b/w2']))
  assert.deepEqual(r.totals, { official: 2, inApp: 1, missing: 0, hidden: 1 })
  assert.deepEqual(r.perCategory.ExportWeapons.hidden, ['/Lotus/A/B/W2'])
  assert.deepEqual(r.perCategory.ExportWeapons.missing, [])
})

test('hidden entries the official data no longer has are listed', async () => {
  const off = await dir(); const app = await dir()
  await put(off, 'ExportWeapons_en.json', { ExportWeapons: [W(1)] })
  const r = compare(await readOfficialEntries(off), await readAppKeys(app), new Set(['/lotus/a/b/w1', '/lotus/gone/thing']))
  assert.deepEqual(r.hiddenNotInOfficial, ['/lotus/gone/thing'])
})

test('reads the hidden list from the exceptions file', async () => {
  const d = await dir()
  await put(d, 'placeholder-exceptions.json', { _comment: 'x', items: [{ uniqueName: '/Lotus/StoreItems/X/Y', reason: 'r' }] })
  assert.deepEqual([...(await readHiddenKeys([join(d, 'placeholder-exceptions.json')]))], ['/lotus/x/y'])
})

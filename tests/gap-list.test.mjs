import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildGapList } from '../scripts/lib/gap-list.mjs'
import { writeStatusFile, statusFilePath } from '../scripts/lib/wiki-status.mjs'

test('gap-list: made-up missing item appears in lines and keys, PASS rows do not', () => {
  const rows = [
    { name: 'Fake Item', uniqueName: '/Lotus/Fake', category: 'resources', status: 'FAIL', failedChecks: ['U1_catalog'] },
    { name: 'Good Item', uniqueName: '/Lotus/Good', category: 'resources', status: 'PASS', failedChecks: [] },
  ]
  const result = buildGapList({ rows })
  assert.equal(result.total, 1, 'only the FAIL row is a gap, got: ' + JSON.stringify(result.byCategory))
  assert.ok(result.keys.includes('resources|/Lotus/Fake'), 'keys should hold the gap key')
  assert.equal(result.keys.length, 1, 'first 5 keys: ' + JSON.stringify(result.keys.slice(0, 5)))
  const joined = result.lines.join('\n')
  assert.ok(joined.includes('Fake Item'), 'lines should name the missing item, got: ' + joined.slice(0, 200))
  assert.ok(!joined.includes('Good Item'), 'PASS rows must not appear')
  assert.ok(result.lines[0].startsWith('Items with a gap: 1'), 'first line: ' + result.lines[0])
})

test('gap-list: hidden rows counted in hiddenCount and left out of lines', () => {
  const rows = [
    { name: 'Secret Item', uniqueName: '/Lotus/Secret', category: 'resources', status: 'FAIL', failedChecks: ['U5_acquisition'] },
    { name: 'Fake Item', uniqueName: '/Lotus/Fake', category: 'resources', status: 'FAIL', failedChecks: ['U1_catalog'] },
  ]
  const result = buildGapList({ rows, hiddenNames: ['Secret Item'] })
  assert.equal(result.hiddenCount, 1)
  assert.equal(result.total, 1, 'hidden row is not a gap in the list')
  assert.ok(!result.keys.includes('resources|/Lotus/Secret'), 'hidden key must be dropped')
  const joined = result.lines.join('\n')
  assert.ok(!joined.includes('Secret Item'), 'hidden name must not appear in lines')
})

test('gap-list: newSinceLast compares against previousKeys, null on first run', () => {
  const rows = [
    { name: 'Old Gap', uniqueName: '/Lotus/Old', category: 'mods', status: 'FAIL', failedChecks: ['U1_catalog'] },
    { name: 'New Gap', uniqueName: '/Lotus/New', category: 'mods', status: 'FAIL', failedChecks: ['U5_acquisition'] },
  ]
  const first = buildGapList({ rows, previousKeys: [] })
  assert.equal(first.newSinceLast, null, 'first run gives null, not the whole list')
  assert.ok(first.lines.some(l => l === 'First run, no earlier list to compare'))

  const second = buildGapList({ rows, previousKeys: ['mods|/Lotus/Old'] })
  assert.deepEqual(second.newSinceLast.map(r => r.name), ['New Gap'])
  assert.ok(second.lines.some(l => l.startsWith('New since last run: 1')))
})

test('gap-list: canary Brysko reports card and way-to-get state', () => {
  const failing = [{ name: 'Brysko', uniqueName: '/Lotus/Brysko', category: 'resources', status: 'FAIL', failedChecks: ['U5_acquisition'] }]
  const withFail = buildGapList({ rows: failing, canaries: ['Brysko'] })
  assert.ok(withFail.canaryLines.includes('Brysko: card yes, way-to-get no'), 'canary lines: ' + JSON.stringify(withFail.canaryLines))

  const passing = [{ name: 'Brysko', uniqueName: '/Lotus/Brysko', category: 'resources', status: 'PASS', failedChecks: [] }]
  const withPass = buildGapList({ rows: passing, canaries: ['Brysko'] })
  assert.ok(withPass.canaryLines.includes('Brysko: card yes, way-to-get yes'), 'canary lines: ' + JSON.stringify(withPass.canaryLines))

  const missing = buildGapList({ rows: [], canaries: ['Brysko'] })
  assert.ok(missing.canaryLines.includes('Brysko: not found in the check'), 'canary lines: ' + JSON.stringify(missing.canaryLines))
})

test('writeStatusFile adds the gap section when gapLines is given', async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'gap-list-root-'))
  try {
    await writeStatusFile(root, { ok: true, gapLines: ['Items with a gap: 1 (hidden on purpose: 0)', 'Fake Item [resources]: no card'] })
    const text = fs.readFileSync(statusFilePath(root), 'utf8')
    assert.ok(text.includes('New and missing from app'), 'heading should be in STATUS.txt')
    assert.ok(text.includes('Fake Item [resources]: no card'), 'gap line should be in STATUS.txt')

    await writeStatusFile(root, { ok: true })
    const text2 = fs.readFileSync(statusFilePath(root), 'utf8')
    assert.ok(!text2.includes('New and missing from app'), 'no gapLines means no section, got: ' + text2.slice(-300))
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true })
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { computeMasteryProgress } from '../src/lib/masteryProgress.js'

// The old per-window copy, pulled from the last saved step (a7c5fe57) so the
// test keeps proving "same numbers as before".
const old = execSync('git show a7c5fe57:src/contexts/MonitoringContext.jsx', { encoding: 'utf8', maxBuffer: 1 << 28 })
const start = old.indexOf('const masteryProgress = useMemo(() => {')
const end = old.indexOf('  }, [inventoryData])', start)
const body = old.slice(start + 'const masteryProgress = useMemo(() => {'.length, end)
const oldFn = new Function('inventoryData', body)

const fakes = [
  null,
  {},
  { account: { mastery_rank: 5 } },
  { account: { mastery_rank: 12 }, warframes: [{ name: 'Grimoire', mastery_xp: 3000 }, { name: ' grimoire ', mastery_xp: 6000 }], amps: [{ unique_name: 'a', mastery_xp: 100 }, { unique_name: 'a', mastery_xp: 900 }], intrinsics: [{ mastery_xp: 2500 }], starchart: { origin_xp: 4000, steel_path_xp: 1000 } },
  { account: { mastery_rank: 30 }, melee: [{ name: 'X', mastery_xp: 9e9 }] },
  { account: { mastery_rank: 0 } },
]

test('shared mastery progress equals the old copy on fake values', () => {
  for (const f of fakes) assert.equal(computeMasteryProgress(f), oldFn(f))
})

test('shared mastery progress equals the old copy on the real saved inventory', (t) => {
  const p = path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data/user/inventory.json')
  if (!fs.existsSync(p)) return t.skip('no saved inventory here')
  const inv = JSON.parse(fs.readFileSync(p, 'utf8'))
  assert.equal(computeMasteryProgress(inv), oldFn(inv))
})

test('both windows use the shared helper', () => {
  for (const f of ['src/contexts/MonitoringContext.jsx', 'src/contexts/MirroredMonitoringProvider.jsx']) {
    const s = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')
    assert.match(s, /computeMasteryProgress\(inventoryData\)/)
    assert.doesNotMatch(s, /const getXPForRank/)
  }
})

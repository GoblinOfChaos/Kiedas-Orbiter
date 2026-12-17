import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { cleanStatName, STAT_TO_PRICER } from '../../src/lib/rivenOcrI18n.js'
import { isBadCardStat } from '../../src/lib/rivenStatGrade.js'

// TASK-31: an unrecognized riven stat must never become a guessed pricing
// name. cleanStatName used to fall back to lowercase+underscores, and the
// Riven overlay sent that invented key to estimate_riven_full.

// DE-verified uncovered stat (see pricingUnknownStat.test.mjs): the official
// ExportUpgrades tag WeaponMeleeComboBonusOnHitMod maps to "Combo Count" in
// RIVEN_STAT_MAP, which is not in the pricer's stat table. Use a clearly
// unknown phrase that matches no known stat even fuzzily, plus the real one
// for the table check.
const UNKNOWN_STAT = 'Some Completely Unknown Stat'

test('cleanStatName returns empty string for an unknown stat instead of a guess', () => {
  assert.equal(cleanStatName(UNKNOWN_STAT, new Map()), '')
  // 'Combo Count' is not a pricer stat (verified against DE ExportUpgrades)
  assert.equal(Object.hasOwn(STAT_TO_PRICER, 'Combo Count'), false)
})

test('cleanStatName still resolves known English stats and localized aliases', () => {
  assert.equal(cleanStatName('Critical Chance', new Map()), 'critical_chance')
  assert.equal(cleanStatName('Damage', new Map()), 'base_damage_/_melee_damage')
  assert.equal(cleanStatName('Zoom', new Map()), 'zoom')
  const aliases = new Map([['krit. chance', 'critical_chance']])
  assert.equal(cleanStatName('Krit. Chance', aliases), 'critical_chance')
})

// Execute the overlay's real doPricing body (extracted from source, like
// pricingUnknownStat.test.mjs does for the Rivens screen effect) and assert
// the pricer is not called when a stat is unknown.
const overlay = fs.readFileSync(new URL('../../src/components/overlays/RivenOverlay.jsx', import.meta.url), 'utf8')
const startMarker = 'const doPricing = useCallback((p, starRank = null) => {'
const start = overlay.indexOf(startMarker)
const end = overlay.indexOf('}, [statAliases]);', start)
assert.ok(start >= 0 && end > start)
const body = overlay.slice(start + startMarker.length, end) // arrow body statements, without the outer braces
const runDoPricing = new Function(
  'p', 'setEstimatedPrice', 'setRivenInfo', 'setStatGrade', 'setPriceUnavailable',
  'captureGenRef', 'aliveRef', 'extractWeaponName', 'getRivenStatGrade',
  'getRivenBaseData', 'computeRivenPerfectness', 'invoke', 'cleanStatName', 'pricerKeyToGradeStat', 'statAliases',
  'isBadCardStat',
  body,
)

function overlayHarness(parsed, aliases = new Map()) {
  const calls = []
  const state = { price: undefined, info: undefined, grade: undefined, unavailable: undefined }
  const gen = { current: 1 }
  const alive = { current: true }
  runDoPricing(
    parsed,
    (v) => { state.price = v }, (v) => { state.info = v }, (v) => { state.grade = v }, (v) => { state.unavailable = v },
    gen, alive,
    (name) => name,
    () => ({ grade: 'B' }),
    () => Promise.resolve(null),
    () => 0,
    (command, args) => { calls.push({ command, ...args }); return Promise.resolve({ price: 100, expected_value: 100 }) },
    cleanStatName,
    (key) => key,
    aliases,
    isBadCardStat,
  )
  return { calls, state }
}

const parsedWith = (names) => ({
  name: 'Test Riven',
  rolls: 2,
  stats: names.map((name, i) => ({ value: '+10%', name })),
})

test('overlay does not call the pricer when a stat is unknown, and flags unavailable', () => {
  const h = overlayHarness(parsedWith(['Critical Chance', UNKNOWN_STAT]))
  assert.equal(h.calls.length, 0, 'estimate_riven_full must not be invoked with a guessed stat')
  assert.equal(h.state.unavailable, true)
  assert.equal(h.state.price, null)
  assert.equal(h.state.info, null)
})

test('overlay still prices fully-known rivens', () => {
  const h = overlayHarness(parsedWith(['Critical Chance', 'Damage']))
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].command, 'estimate_riven_full')
  assert.deepEqual(h.calls[0].input, {
    weapon_name: 'Test Riven',
    re_rolls: 2,
    positive1: 'critical_chance',
    positive2: 'base_damage_/_melee_damage',
    positive3: null,
    negative: null,
  })
  assert.equal(h.state.unavailable, false)
})

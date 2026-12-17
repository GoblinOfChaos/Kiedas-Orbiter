import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const screen = fs.readFileSync(new URL('../../src/screens/Rivens.jsx', import.meta.url), 'utf8')
const card = fs.readFileSync(new URL('../../src/components/RivenCard.jsx', import.meta.url), 'utf8')
const parser = fs.readFileSync(new URL('../../src/lib/inventoryParser.js', import.meta.url), 'utf8')
const statMapSource = parser.match(/export const RIVEN_STAT_MAP = (\{[\s\S]*?\n\});/)[1]
const statMap = new Function(`return ${statMapSource}`)()
const pricerMapSource = screen.match(/const STAT_TO_PRICER = (\{[\s\S]*?\n\});/)[1]
const pricerMap = new Function(`return ${pricerMapSource}`)()

// Verified in the owner's read-only official ExportUpgrades.json, under
// /Lotus/Upgrades/Mods/Randomized/PlayerMeleeWeaponRandomModRare, upgradeEntries:
// tag WeaponMeleeComboBonusOnHitMod, canBeBuff true, locTag
// /Lotus/Language/Upgrades/MeleeComboGainExtraChance.
// The same raw tag was found in the saved inventory's Riven buffs.
const uncoveredStat = statMap.WeaponMeleeComboBonusOnHitMod
assert.equal(uncoveredStat, 'Combo Count')
assert.equal(Object.hasOwn(pricerMap, uncoveredStat), false)

// Execute the actual pricing effect without starting React, the app or a build.
const effectStart = screen.indexOf('// Batch price all unveiled rivens')
const effectEnd = screen.indexOf('  const unveiledCount', effectStart)
assert.ok(effectStart >= 0 && effectEnd > effectStart)
const runEffect = new Function('allRivens', 'rivenKeys', 'pricingRef', 'setPricingCache',
  'retryCountRef', 'setRetryTick', 'invoke', 'setTimeout', 'console', 'useEffect',
  'STAT_TO_PRICER', `const retryTick = 0; ${screen.slice(effectStart, effectEnd)}`)

function riven(id, stats, extra = {}) {
  return { item_id: id, name: `Test ${id}`, weapon_name_en: 'test_weapon', stats, ...extra }
}

const stat = (statKey, positive = true) => ({ statKey, tag: statKey, positive })
const estimate = (price) => ({ price })

function harness(rivens, results = [], cache = {}) {
  const calls = []
  const timers = []
  const warnings = []
  const ref = { current: cache }
  const retry = { current: 0 }
  let shown = cache
  let cleanup
  let settle
  const keys = new Map(rivens.map(r => [r, r.item_id]))
  const run = () => runEffect(rivens, keys, ref, next => { shown = next }, retry, () => {},
    (command, args) => {
      calls.push({ command, ...args })
      return new Promise(resolve => { settle = resolve })
    }, (fn, delay) => timers.push({ fn, delay }),
    { warn: message => warnings.push(message), error: message => assert.fail(message) },
    fn => { cleanup = fn() }, pricerMap)
  run()
  return {
    calls, timers, warnings, ref, retry, run,
    shown: () => shown,
    cancel: () => cleanup?.(),
    finish: async () => { settle?.(results); await Promise.resolve(); await Promise.resolve() },
  }
}

test('a real uncovered stat blocks its whole Riven and keeps mixed batch results aligned', async () => {
  const rivens = [
    riven('first', [stat('Critical Chance'), stat('Damage')]),
    riven('unsupported', [stat('Critical Chance'), stat(uncoveredStat)]),
    riven('last', [stat('Multishot'), stat('Zoom', false)]),
  ]
  const h = harness(rivens, [estimate(110), estimate(220)])
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].command, 'estimate_riven_full_batch')
  assert.deepEqual(h.calls[0].inputs.map(i => i.positive2), ['base_damage_/_melee_damage', null])
  assert.equal(h.calls[0].inputs[1].negative, 'zoom')
  await h.finish()
  assert.equal(h.shown().first.price, 110)
  assert.equal(h.shown().last.price, 220)
  assert.equal(h.shown().unsupported.price, null)
  assert.equal(h.shown().unsupported.unavailable_reason, 'unsupported_stat')
})

test('an unsupported curse blocks pricing too and does not schedule retries', async () => {
  const h = harness([riven('unsupported', [stat('Critical Damage'), stat(uncoveredStat, false)])])
  await h.finish()
  assert.equal(h.calls.length, 0)
  assert.equal(h.shown().unsupported.unavailable_reason, 'unsupported_stat')
  assert.deepEqual(h.timers, [])
  h.run()
  assert.equal(h.calls.length, 0)
})

test('missing stat names and object property names cannot become pricing inputs', async () => {
  const h = harness([
    riven('missing', [{ positive: true }]),
    riven('object-property', [stat('toString')]),
  ])
  await h.finish()
  assert.equal(h.calls.length, 0)
  assert.equal(h.shown().missing.unavailable_reason, 'unsupported_stat')
  assert.equal(h.shown()['object-property'].unavailable_reason, 'unsupported_stat')
})

test('known English keys, old English tags, rerolls and empty optional slots still work', async () => {
  const h = harness([
    riven('known', [
      { statKey: 'Damage', tag: 'localized display text', positive: true },
      { tag: 'Critical Damage', positive: true },
      stat('Recoil', false),
    ], { rerolls: 7, weapon_name: 'localized weapon text' }),
    riven('veiled', [stat(uncoveredStat)], { veiled: true }),
    riven('challenge', [stat(uncoveredStat)], { challenge: true }),
  ], [estimate(120)])
  assert.deepEqual(h.calls[0].inputs, [{
    weapon_name: 'test_weapon', re_rolls: 7,
    positive1: 'base_damage_/_melee_damage', positive2: 'critical_damage',
    positive3: null, negative: 'recoil',
  }])
  await h.finish()
  assert.deepEqual(h.shown(), { known: estimate(120) })
  h.run()
  assert.equal(h.calls.length, 1)
})

test('supported Riven retries still work when another Riven has an unknown stat', async () => {
  const h = harness([
    riven('unsupported', [stat(uncoveredStat)]),
    riven('known', [stat('Damage')]),
  ], [null], { previous: estimate(50) })
  await h.finish()
  assert.equal(h.shown().previous.price, 50)
  assert.equal(h.shown().unsupported.unavailable_reason, 'unsupported_stat')
  assert.equal(h.shown().known, undefined)
  assert.deepEqual(h.timers.map(t => t.delay), [3000])
  assert.equal(h.retry.current, 1)
  h.run()
  assert.equal(h.calls[1].inputs.length, 1)
})

test('leaving the screen still prevents a late estimate from being stored', async () => {
  const h = harness([riven('known', [stat('Damage')])], [estimate(150)])
  h.cancel()
  await h.finish()
  assert.deepEqual(h.shown(), {})
})

test('the card explains unavailable prices and only shows price tooltips for priced Rivens', () => {
  assert.match(card, /estimate\?\.unavailable_reason === 'unsupported_stat' && !riven\.veiled && !riven\.challenge/)
  assert.match(card, />\s*Price unavailable\s*<\/span>/)
  assert.match(card, /title="This Riven has a stat the price estimate does not support\."/)
  assert.match(card, /if \(!cardRef\.current \|\| estimate\?\.price == null\) return/)
  assert.match(card, /showTooltip && tooltipPos && estimate\?\.price != null/)
})

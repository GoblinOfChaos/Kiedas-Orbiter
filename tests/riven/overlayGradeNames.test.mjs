import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { registerHooks } from 'node:module'
import { loadRealHarness, DEFAULT_DATA_DIR, REPO } from '../../scripts/lib/real-data-harness.mjs'

// Serve the real riven_good_rolls.json when rivenGrader.js calls invoke('read_file_bytes', ...).
const goodRollsPath = path.join(REPO, 'src-tauri/data/assets/data/riven_good_rolls.json')
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === './logging/tauri' && ctx.parentURL?.endsWith('/src/lib/rivenGrader.js')) {
      return {
        url: `data:text/javascript,import fs from 'node:fs';export const invoke=async(cmd,args)=>cmd==='read_file_bytes'?fs.readFileSync(${JSON.stringify(goodRollsPath)}):null;`,
        shortCircuit: true,
      }
    }
    return next(spec, ctx)
  },
})

const { parseInventory } = await import('../../src/lib/inventoryParser.js')
const { loadRivenGoodRolls, getRivenStatGrade } = await import('../../src/lib/rivenGrader.js')
const { cleanStatName, pricerKeyToGradeStat } = await import('../../src/lib/rivenOcrI18n.js')

const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
const invPath = path.join(dataDir, 'user/inventory.json')
const inv = JSON.parse(fs.readFileSync(invPath, 'utf8'))

const harness = await loadRealHarness({ dataDir, locale: 'en' })
await loadRivenGoodRolls()

const parsed = parseInventory(inv, harness.exportsBundle, harness.dict, 'en', null)
const unveiledRivens = (parsed.rivens || []).filter((r) => !r.is_challenge && (r.stats || []).length > 0)

test('real save has unveiled rivens and overlay grading route matches Rivens screen', () => {
  assert.ok(unveiledRivens.length > 0, 'expected unveiled rivens in real save')

  const knownTableVsParserDiffs = new Map([
    ['Additional Combo Count Chance', 'Combo Count'],
  ])

  for (const r of unveiledRivens) {
    const weaponKey = r.weapon_name_en || r.weapon_name || r.name.replace(/ Riven.*$/, '')
    const screenGrade = getRivenStatGrade(r, weaponKey)

    const overlayStats = r.stats.map((s) => {
      const pricerKey = cleanStatName(s.tag, new Map())
      const gradeKey = pricerKeyToGradeStat(pricerKey, r.weapon_type)
      // An unknown card name ('Heavy Attack Efficiency') has no price-model key yet: the pop-up declines to price it, not part of TASK-143.
      if (!pricerKey) return { statKey: s.statKey, positive: s.positive }
      const expectedKey = knownTableVsParserDiffs.get(gradeKey) === s.statKey ? gradeKey : s.statKey
      assert.equal(
        gradeKey,
        expectedKey,
        `${r.name} (${weaponKey}, type=${r.weapon_type}): displayed "${s.tag}" -> pricer "${pricerKey}" -> "${gradeKey}" (expected "${expectedKey}")`,
      )
      return { statKey: gradeKey, positive: s.positive }
    })

    const overlayGrade = getRivenStatGrade({ stats: overlayStats, perfectness: r.perfectness ?? 0 }, weaponKey)
    assert.equal(
      overlayGrade.grade,
      screenGrade.grade,
      `${r.name} (${weaponKey}): overlay grade ${overlayGrade.grade} !== screen grade ${screenGrade.grade}`,
    )
  }
})

test('pricerKeyToGradeStat handles weapon-class splits and keeps pricer names intact', () => {
  assert.equal(cleanStatName('Multishot', new Map()), 'multishot')
  assert.equal(cleanStatName('Damage', new Map()), 'base_damage_/_melee_damage')
  assert.equal(cleanStatName('Melee Damage', new Map()), 'base_damage_/_melee_damage')
  assert.equal(cleanStatName('Fire Rate', new Map()), 'fire_rate_/_attack_speed')
  assert.equal(cleanStatName('Attack Speed', new Map()), 'fire_rate_/_attack_speed')

  assert.equal(pricerKeyToGradeStat('multishot', 'rifle'), 'Multishot')
  assert.equal(pricerKeyToGradeStat('base_damage_/_melee_damage', 'rifle'), 'Damage')
  assert.equal(pricerKeyToGradeStat('base_damage_/_melee_damage', 'melee'), 'Melee Damage')
  assert.equal(pricerKeyToGradeStat('fire_rate_/_attack_speed', 'rifle'), 'Attack Speed')
  assert.equal(pricerKeyToGradeStat('fire_rate_/_attack_speed', 'melee'), 'Attack Speed')
})

test('RivenOverlay doPricing sends table names to getRivenStatGrade and pricer names to estimate_riven_full', async () => {
  const overlaySrc = fs.readFileSync(new URL('../../src/components/overlays/RivenOverlay.jsx', import.meta.url), 'utf8')
  const startMarker = 'const doPricing = useCallback((p, starRank = null) => {'
  const start = overlaySrc.indexOf(startMarker)
  const end = overlaySrc.indexOf('}, [statAliases]);', start)
  assert.ok(start >= 0 && end > start)
  const body = overlaySrc.slice(start + startMarker.length, end)
  const runDoPricing = new Function(
    'p', 'starRank', 'setEstimatedPrice', 'setRivenInfo', 'setStatGrade', 'setPriceUnavailable',
    'setStatLetterGrades', 'captureGenRef', 'aliveRef', 'extractWeaponName',
    'getRivenStatGrade', 'getRivenBaseData', 'computeRivenPerfectness', 'weaponTypeFromRivenType',
    'resolveRivenRank', 'maxRankValueFromOcr', 'rivenStatGrade', 'ocrStatUncertainty',
    'lenientStatKey', 'invoke', 'cleanStatName', 'pricerKeyToGradeStat', 'statAliases', 'isBadCardStat',
    body,
  )

  const gradeCalls = []
  const invokeCalls = []
  const noop = () => {}
  runDoPricing(
    {
      name: 'Plague Keewar',
      rolls: 0,
      stats: [
        { value: '+50%', name: 'Melee Damage' },
        { value: '+25%', name: 'Attack Speed' },
      ],
    },
    null,
    noop, noop, noop, noop, noop,
    { current: 1 }, { current: true },
    (n) => n,
    (riven) => { gradeCalls.push(riven); return { grade: 'B' } },
    () => Promise.resolve({ riven_type: 'LotusModularMeleeRandomModRare' }),
    () => 50,
    () => 'melee',
    () => 8,
    () => 50,
    () => null,
    () => 0,
    (n) => n,
    (cmd, args) => { invokeCalls.push({ cmd, args }); return Promise.resolve({}) },
    cleanStatName,
    pricerKeyToGradeStat,
    new Map(),
    () => false,
  )
  await new Promise((r) => setTimeout(r, 10))

  assert.equal(invokeCalls.length, 1)
  assert.equal(invokeCalls[0].cmd, 'estimate_riven_full')
  assert.equal(invokeCalls[0].args.input.positive1, 'base_damage_/_melee_damage')
  assert.equal(invokeCalls[0].args.input.positive2, 'fire_rate_/_attack_speed')

  const lastGrade = gradeCalls[gradeCalls.length - 1]
  assert.deepEqual(
    lastGrade.stats.map((s) => s.statKey),
    ['Melee Damage', 'Attack Speed'],
  )
})

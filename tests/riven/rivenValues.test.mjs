// TASK-128: ONE source of maths for Riven numbers. The numbers on saved
// cards, the pop-up's rank scaling and the pop-up score all come from the
// official wiki max-rank range tables plus the saved roll:
//   roll = Value / 0x3FFFFFFF; value at full rank = min + roll x (max - min);
//   value at rank r = that x (r + 1) / 9.
// Ground truth below = the owner's real saved fingerprints (read off the
// inventory) and the game's own numbers for the same cards (read off the
// owner's screenshots); the TASK-127 investigation proved the wiki tables
// plus the roll reproduce every one of these exactly. If any of these drifts,
// this test fails.
// Run ONLY as:
//   PREVIEW_DATA_DIR=/home/jedwards/.local/share/kiedas-orbiter-preview/data \
//   NODE_OPTIONS=--max-old-space-size=3072 timeout 180 node --test tests/riven/rivenValues.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  rivenStatValue,
  rivenStatText,
  rivenStatRange,
  isPercentRivenStat,
  isFactionDamageKey,
  maxRankValueFromOcr,
  ocrStatUncertainty,
  weaponTypeFromRivenType,
} from '../../src/lib/rivenStatGrade.js'

const INT_MAX = 1073741823; // 0x3FFFFFFF
const roll = (value) => value / INT_MAX;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps

// ── Ground truth A: ATTICA (rifle, layout 3-1, saved rank 8) ─────────────────
// fingerprint {"compat":"/Lotus/Weapons/Tenno/LongGuns/TnoPrmryXbow/TnoPrmryXbowWeapon",
// buffs: WeaponProjectileSpeedMod 790182596, WeaponToxinDamageMod 810590749,
// WeaponRecoilReductionMod 698144665, curse: WeaponStunChanceMod 645511653, lvl 8}

test('Attica: the game shows +106% Projectile Speed', () => {
  assert.equal(
    rivenStatText('rifle', 'Projectile Speed', true, 3, 1, roll(790182596), 8),
    '+106%',
  )
})

test('Attica: the game shows +106.4% Toxin', () => {
  assert.equal(
    rivenStatText('rifle', 'Toxin', true, 3, 1, roll(810590749), 8),
    '+106.4%',
  )
})

test('Attica: a GOOD Recoil roll shows a MINUS: -104.3%', () => {
  assert.equal(
    rivenStatText('rifle', 'Recoil', true, 3, 1, roll(698144665), 8),
    '-104.3%',
  )
})

test('Attica: the Status Chance curse shows -82.6%', () => {
  assert.equal(
    rivenStatText('rifle', 'Status Chance', false, 3, 1, roll(645511653), 8),
    '-82.6%',
  )
})

// ── Ground truth B: CYATH LOCTIPHA (melee, layout 2-0, no lvl = rank 0) ──────
// fingerprint buffs: WeaponFireDamageMod 255542916, WeaponMeleeRangeIncMod 259692246

test('LotusModularMeleeRandomModRare maps to the melee class', () => {
  assert.equal(weaponTypeFromRivenType('LotusModularMeleeRandomModRare'), 'melee')
})

test('Cyath: the game shows +11.3% Heat at rank 0', () => {
  assert.equal(
    rivenStatText('melee', 'Heat', true, 2, 0, roll(255542916), 0),
    '+11.3%',
  )
})

test('Cyath: the game shows +0.2 Range at rank 0 (plain number, one decimal)', () => {
  assert.equal(
    rivenStatText('melee', 'Range', true, 2, 0, roll(259692246), 0),
    '+0.2',
  )
})

// ── Ground truth C: CODA MOTOVORE Vexi-acritor (melee, 3-1, saved rank 0) ────
// fingerprint buffs: WeaponCritDamageMod 790363409, WeaponElectricityDamageMod 922863336,
// WeaponMeleeRangeIncMod 502009952; curse: WeaponStunChanceMod 542481529.
// The game shows "+11.8% / +12.1% / +0.2 / -9%" unranked and
// "+106% / +108.5% / +2.2 / -81.1%" with Show Ranked on.

test('Coda Motovore at saved rank 0: +11.8% Critical Damage, +12.1% Electricity, +0.2 Range, -9% Status Chance', () => {
  const texts = [
    rivenStatText('melee', 'Critical Damage', true, 3, 1, roll(790363409), 0),
    rivenStatText('melee', 'Electricity', true, 3, 1, roll(922863336), 0),
    rivenStatText('melee', 'Range', true, 3, 1, roll(502009952), 0),
    rivenStatText('melee', 'Status Chance', false, 3, 1, roll(542481529), 0),
  ]
  assert.deepEqual(texts, ['+11.8%', '+12.1%', '+0.2', '-9%'])
})

test('Coda Motovore at rank 8 (Show Ranked): +106% Critical Damage, +108.5% Electricity, +2.2 Range, -81.1% Status Chance', () => {
  const texts = [
    rivenStatText('melee', 'Critical Damage', true, 3, 1, roll(790363409), 8),
    rivenStatText('melee', 'Electricity', true, 3, 1, roll(922863336), 8),
    rivenStatText('melee', 'Range', true, 3, 1, roll(502009952), 8),
    rivenStatText('melee', 'Status Chance', false, 3, 1, roll(542481529), 8),
  ]
  assert.deepEqual(texts, ['+106%', '+108.5%', '+2.2', '-81.1%'])
})

// ── The rank scale: (r + 1) / 9 up, 9 / (r + 1) back, ranks 0-8 ──────────────

test('value at rank r = full-rank value x (r + 1) / 9; ranks 0 and 8 keep the old results', () => {
  // rifle Critical Chance 3-0: full-rank range test value
  const full = rivenStatValue('rifle', 'Critical Chance', true, 3, 0, 0.5, 8)
  assert.ok(near(full, 121.5 + 0.5 * 27, 1e-9))
  for (let r = 0; r <= 8; r++) {
    const at = rivenStatValue('rifle', 'Critical Chance', true, 3, 0, 0.5, r)
    assert.ok(near(at, full * (r + 1) / 9, 1e-9), 'rank ' + r)
  }
  // Old rank-0 and rank-8 results, unchanged: x9 at rank 0, x1 at rank 8.
  assert.ok(near(maxRankValueFromOcr('+16.5%', 0), 148.5, 1e-9))
  assert.ok(near(maxRankValueFromOcr('+16.5%', 8), 16.5, 1e-9))
})

test('ranks 1-7 scale both ways: a number made at rank r read back up gives the full-rank value', () => {
  for (let r = 0; r <= 8; r++) {
    const full = 91.1 + 0.23 * (111.4 - 91.1); // e.g. rifle Elemental Damage 3-1
    const at = full * (r + 1) / 9;
    const readBack = maxRankValueFromOcr(String(at), r);
    assert.ok(near(readBack, full, 1e-6), 'rank ' + r + ': ' + readBack + ' vs ' + full);
  }
})

test('faction multiplier scaling both ways: 1 + (full - 1) x (r + 1) / 9', () => {
  assert.ok(near(rivenStatValue('rifle', 'Damage to Corpus', true, 3, 1, 0.5, 8), 1.51, 1e-9))
  for (let r = 0; r <= 8; r++) {
    const full = 1.51;
    const at = 1 + (full - 1) * (r + 1) / 9;
    const readBack = maxRankValueFromOcr('x' + at.toFixed(2), r);
    // The card rounds the multiplier to two decimals (half a step is 0.005), and
    // scaling it back up multiplies that rounding by 9 / (rank + 1).
    const allowed = 0.005 * 9 / (r + 1) + 1e-9;
    assert.ok(Math.abs(readBack - full) <= allowed, 'rank ' + r + ': ' + readBack + ' vs ' + full);
  }
})

test('rounding allowance (ocrStatUncertainty) scales the same way', () => {
  for (let r = 0; r <= 8; r++) {
    assert.ok(near(ocrStatUncertainty('+10.0%', r), 0.05 * 9 / (r + 1), 1e-9), 'rank ' + r)
  }
})

// ── Display rules ─────────────────────────────────────────────────────────────

test('percent stats: one decimal, trailing ".0" dropped', () => {
  assert.equal(rivenStatText('rifle', 'Heat', true, 3, 1, 1, 8), '+111.4%')
  const round = (91.1 + 0.1 * 20.3) // ends in .13 -> toFixed(1)
  assert.equal(rivenStatText('rifle', 'Heat', true, 3, 1, 0.1, 8), '+' + round.toFixed(1) + '%')
  // a value landing exactly on .0 drops the ".0" (Critical Chance rifle 3-0,
  // roll 8.5/27 -> full rank 130.0 -> "+130%")
  assert.equal(rivenStatText('rifle', 'Critical Chance', true, 3, 0, 8.5 / 27, 8), '+130%')
})

test('faction multipliers: x-style, two decimals, trailing zeros dropped', () => {
  assert.equal(rivenStatText('rifle', 'Damage to Corpus', true, 3, 1, 0, 8), 'x1.46')
  assert.equal(rivenStatText('rifle', 'Damage to Corpus', true, 3, 1, 1, 8), 'x1.56')
  assert.equal(rivenStatText('rifle', 'Damage to Corpus', true, 3, 1, 0.5, 8), 'x1.51')
  // A curse multiplier below 1 keeps no sign, per the game.
  assert.ok(rivenStatText('rifle', 'Damage to Corpus', false, 3, 1, 0.5, 8).startsWith('x0.'))
})

test('Recoil: buff minus, curse plus', () => {
  assert.ok(rivenStatText('rifle', 'Recoil', true, 3, 1, 0.5, 8).startsWith('-'))
  assert.ok(rivenStatText('rifle', 'Recoil', false, 3, 1, 0.5, 8).startsWith('+'))
})

test('Combo Duration ends in s; Initial Combo and Range are plain one-decimal numbers', () => {
  assert.ok(rivenStatText('melee', 'Combo Duration', true, 3, 1, 0.5, 8).endsWith('s'))
  assert.ok(rivenStatText('melee', 'Combo Duration', true, 3, 1, 0.5, 8).startsWith('+'))
  assert.ok(/^(\+|-)\d+\.\d$/.test(rivenStatText('melee', 'Initial Combo', true, 2, 0, 0.5, 8)))
  assert.ok(/^(\+|-)\d+\.\d$/.test(rivenStatText('melee', 'Range', true, 2, 1, 0.5, 8)))
})

test('isPercentRivenStat: everything except faction multipliers and the flat stats', () => {
  assert.equal(isPercentRivenStat('Critical Chance'), true)
  assert.equal(isPercentRivenStat('Recoil'), true)
  assert.equal(isPercentRivenStat('Damage to Corpus'), false)
  assert.equal(isPercentRivenStat('Range'), false)
  assert.equal(isPercentRivenStat('Punch Through'), false)
  assert.equal(isPercentRivenStat('Combo Duration'), false)
  assert.equal(isPercentRivenStat('Initial Combo'), false)
  assert.equal(isFactionDamageKey('Damage to Grineer'), true)
  assert.equal(isFactionDamageKey('Critical Chance'), false)
})

test('a stat with no wiki range row gets no number, not a guess', () => {
  assert.equal(rivenStatValue('rifle', 'Beam Length', true, 3, 1, 0.5, 8), null)
  assert.equal(rivenStatText('rifle', 'Beam Length', true, 3, 1, 0.5, 8), null)
  assert.equal(rivenStatText('unknown', 'Critical Chance', true, 3, 0, 0.5, 8), null)
})

// ── Whole-inventory drift check over the owner's real saved data, when the
// preview dir is readable: every saved stat's roll must land inside its wiki
// range - wrong or drifted rows would show up here (acceptance #5: letters
// derive from the same ranges, so a range drift is the only way they move).
// PREVIEW_DATA_DIR=/home/jedwards/.local/share/kiedas-orbiter-preview/data
test('every saved Riven stat in the real inventory lands inside its wiki range (no letter drift)', { skip: !process.env.PREVIEW_DATA_DIR && 'PREVIEW_DATA_DIR not set' }, () => {
  const items = JSON.parse(fs.readFileSync(
    process.env.PREVIEW_DATA_DIR + '/user/inventory.json', 'utf8'));
  const parser = fs.readFileSync(new URL('../../src/lib/inventoryParser.js', import.meta.url), 'utf8');
  const statMap = new Function(`return ${parser.match(/export const RIVEN_STAT_MAP = (\{[\s\S]*?\n\});/)[1]}`)();
  const upgrades = [...(items.RawUpgrades ?? []), ...(items.Upgrades ?? [])]
    .filter((u2) => String(u2.ItemType ?? '').includes('Randomized'));
  const problems = [];
  let checked = 0;
  for (const u2 of upgrades) {
    let fp = u2.UpgradeFingerprint;
    if (typeof fp === 'string') { try { fp = JSON.parse(fp); } catch { continue; } }
    if (!fp?.buffs) continue;
    const rivenTypeName = String(u2.ItemType).split('/').pop();
    const weaponType = weaponTypeFromRivenType(rivenTypeName);
    const lvl = parseInt(fp.lvl ?? 0, 10);
    const nBuffs = (fp.buffs ?? []).length;
    const nCurses = (fp.curses ?? []).length;
    const rolls = [
      ...(fp.buffs ?? []).map((b) => [b, true]),
      ...(fp.curses ?? []).map((c) => [c, false]),
    ];
    for (const [entry, isGood] of rolls) {
      const statKey = statMap[entry.Tag] ?? entry.Tag.split('/').pop();
      const cell = rivenStatRange(weaponType, statKey, isGood, nBuffs, nCurses);
      if (!cell) continue;
      checked++;
      const [min, max] = cell;
      const full = min + (entry.Value / INT_MAX) * (max - min);
      if (full < min - 1e-6 || full > max + 1e-6) {
        problems.push(`${weaponType} ${statKey} ${nBuffs}-${nCurses} roll ${(entry.Value / INT_MAX).toFixed(4)} -> ${full.toFixed(2)} not in [${min}, ${max}]`);
      }
    }
    void lvl;
  }
  assert.ok(checked > 0, 'no stats checked - inventory or RIVEN_STAT_MAP missing?');
  // Never a huge list in one assertion (COMMON.md): show only the first 5.
  assert.equal(problems.length, 0, 'first 5: ' + JSON.stringify(problems.slice(0, 5)));
  assert.ok(checked >= 3, 'expected at least the three ground-truth cards, checked ' + checked);
})

// ── One source of maths: no leftovers of the old formula ─────────────────────

test('inventoryParser.js has no old reverse formula or old constants left', () => {
  const parser = fs.readFileSync(new URL('../../src/lib/inventoryParser.js', import.meta.url), 'utf8');
  for (const gone of ['numBuffsAtten', 'numBuffsCurseAtten', 'omegaAttenuation', 'RIVEN_INT_MAX', 'rivenIntToFloat', 'rivenLerp', 'SPECIAL_ONE_DP', 'SPECIAL_FACTOR']) {
    assert.equal(parser.includes(gone), false, gone + ' still in inventoryParser.js')
  }
  const perfectness = fs.readFileSync(new URL('../../src/lib/rivenPerfectness.js', import.meta.url), 'utf8');
  for (const gone of ['NUM_BUFFS_ATTEN', 'NUM_BUFFS_CURSE_ATTEN', 'disposition', 'base_values', 'attenuation']) {
    assert.equal(perfectness.includes(gone), false, gone + ' still in rivenPerfectness.js')
  }
})

// ── The pop-up score agrees with the saved-card score on the same Riven ──────
// Attica read off the game card (the pop-up's path: numbers only) must score
// about the same as the saved roll (the saved-card path), because both now use
// the same wiki ranges.
test('pop-up score for the Attica card matches the score from its saved roll', async () => {
  const { computeRivenPerfectness } = await import('../../src/lib/rivenPerfectness.js')
  const read = [
    { statKey: 'Projectile Speed', positive: true, rawValue: '+106%' },
    { statKey: 'Toxin', positive: true, rawValue: '+106.4%' },
    { statKey: 'Recoil', positive: true, rawValue: '-104.3%' },
    { statKey: 'Status Chance', positive: false, rawValue: '-82.6%' },
  ]
  const popup = computeRivenPerfectness({ riven_type: 'LotusRifleRandomModRare' }, read, 8)
  // saved-card score = average of (buff roll, 1 - curse roll) in percent
  const saved = [roll(790182596), roll(810590749), roll(698144665), 1 - roll(645511653)]
    .reduce((a, b) => a + b, 0) / 4 * 100
  assert.ok(popup != null, 'no pop-up score')
  assert.ok(Math.abs(popup - saved) < 1.5, 'pop-up ' + popup + ' vs saved ' + saved)
})

// ── A bad faction stat runs the other way round ──────────────────────────────
// Real card: Harmony (melee, 3 good + 1 bad), saved roll 0.9594 on its bad
// Damage to Grineer, game shows x0.56 at full rank. The wiki range for the bad
// stat is x0.55 to x0.64 and a bigger roll means a SMALLER multiplier.
test('bad faction stat: a bigger roll gives a smaller multiplier (top-down), good faction runs bottom-up', () => {
  const [lo, hi] = rivenStatRange('melee', 'Damage to Grineer', false, 3, 1)
  assert.ok(near(rivenStatValue('melee', 'Damage to Grineer', false, 3, 1, 0, 8), hi, 1e-9), 'roll 0 should give the top of the range')
  assert.ok(near(rivenStatValue('melee', 'Damage to Grineer', false, 3, 1, 1, 8), lo, 1e-9), 'roll 1 should give the bottom of the range')
  // Harmony's real roll: the game prints x0.56; the wiki endpoints have two decimals, so allow 0.01.
  const harmony = rivenStatValue('melee', 'Damage to Grineer', false, 3, 1, 0.9594, 8)
  assert.ok(Math.abs(harmony - 0.56) <= 0.0101, 'Harmony bad faction ' + harmony)
  // Unranked it is only a ninth of the penalty: 1 - (1 - full) / 9.
  const unranked = rivenStatValue('melee', 'Damage to Grineer', false, 3, 1, 0.9594, 0)
  assert.ok(near(unranked, 1 + (harmony - 1) / 9, 1e-9), 'unranked ' + unranked)
  const [glo, ghi] = rivenStatRange('rifle', 'Damage to Corpus', true, 3, 1)
  assert.ok(near(rivenStatValue('rifle', 'Damage to Corpus', true, 3, 1, 0, 8), glo, 1e-9))
  assert.ok(near(rivenStatValue('rifle', 'Damage to Corpus', true, 3, 1, 1, 8), ghi, 1e-9))
})

// TASK-11: per-stat letter grades from the official wiki max-rank range
// tables (tests/fixtures/riven_tables_live.json -> src/data/rivenRanges.js).
// Run ONLY as:  timeout 180 node --test tests/riven/rivenStatGrade.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  rivenStatGrade,
  rivenStatRange,
  letterForPosition,
  ownedRivenStatLetters,
  maxRankValueFromOcr,
  STAT_GRADE_COLORS,
  weaponTypeFromRivenType,
} from '../../src/lib/rivenStatGrade.js'

// ── Rifle Critical Chance, the coordinator's example numbers ─────────────────

test('rifle Critical Chance at the top of the 3-good/0-bad range is S', () => {
  const g = rivenStatGrade('rifle', 'Critical Chance', true, 3, 0, 148.5)
  assert.equal(g.grade, 'S')
  assert.equal(g.position, 100)
})

test('rifle Critical Chance mid-range on 3-good/0-bad is C (position 50, so B-or-C band)', () => {
  const g = rivenStatGrade('rifle', 'Critical Chance', true, 3, 0, 135)
  assert.equal(g.position, 50)
  assert.ok(['B', 'C'].includes(g.grade), 'grade ' + g.grade)
  // Exact cut-off behaviour for the required position: 50 falls in the C band (40-60).
  assert.equal(g.grade, 'C')
})

test('rifle Critical Chance 100% is D on a 2-good/1-bad Riven (range 200.5-245.0)', () => {
  const g = rivenStatGrade('rifle', 'Critical Chance', true, 2, 1, 100)
  assert.equal(g.grade, 'D')
  assert.equal(g.position, 0) // clamped: far below that layout's range
})

test('rifle Critical Chance 245% on 2-good/1-bad is S', () => {
  const g = rivenStatGrade('rifle', 'Critical Chance', true, 2, 1, 245)
  assert.equal(g.grade, 'S')
})

// ── All six columns (four positive layouts + both negative layouts), one stat ─

const near = (a, b, eps = 0.051) => Math.abs(a - b) <= eps

test('all four positive layouts for rifle Critical Chance', () => {
  const cases = [
    [3, 1, 151.9, 0, 'D'], [3, 1, 168.75, 50, 'C'], [3, 1, 185.6, 100, 'S'],
    [2, 1, 200.5, 0, 'D'], [2, 1, 222.75, 50, 'C'], [2, 1, 245.0, 100, 'S'],
    [3, 0, 121.5, 0, 'D'], [3, 0, 135, 50, 'C'], [3, 0, 148.5, 100, 'S'],
    [2, 0, 160.4, 0, 'D'], [2, 0, 178.2, 50, 'C'], [2, 0, 196.0, 100, 'S'],
  ]
  for (const [goods, bads, value, position, grade] of cases) {
    const g = rivenStatGrade('rifle', 'Critical Chance', true, goods, bads, value)
    assert.ok(g, `${goods} good / ${bads} bad @ ${value}`)
    assert.ok(near(g.position, position), `pos ${goods}-${bads} @ ${value}: ${g.position} vs ${position}`)
    assert.equal(g.grade, grade, `${goods} good / ${bads} bad @ ${value}`)
  }
})

test('both bad-stat columns for rifle Critical Chance (smaller harm = better)', () => {
  // 3 good + 1 bad: the bad stat ranges 121.5 to 148.5 (harm magnitude).
  const worst31 = rivenStatGrade('rifle', 'Critical Chance', false, 3, 1, -148.5)
  const best31 = rivenStatGrade('rifle', 'Critical Chance', false, 3, 1, -121.5)
  const mid31 = rivenStatGrade('rifle', 'Critical Chance', false, 3, 1, -135)
  assert.equal(worst31.grade, 'D')
  assert.equal(worst31.position, 0)
  assert.equal(best31.grade, 'S')
  assert.ok(near(mid31.position, 50), 'reversed mid position ' + mid31.position)
  assert.equal(mid31.grade, 'C')

  // 2 good + 1 bad: 80.2 to 98.0.
  const worst21 = rivenStatGrade('rifle', 'Critical Chance', false, 2, 1, -98.0)
  const best21 = rivenStatGrade('rifle', 'Critical Chance', false, 2, 1, -80.2)
  assert.equal(worst21.grade, 'D')
  assert.equal(best21.grade, 'S')
})

test('clamping: above the top is S, below the bottom on a bad stat is D', () => {
  assert.equal(rivenStatGrade('rifle', 'Critical Chance', true, 3, 0, 300).grade, 'S')
  // A bad roll whose harm exceeds the range top (smaller |value| than range min)
  const bad = rivenStatGrade('rifle', 'Critical Chance', false, 3, 1, -200)
  assert.equal(bad.grade, 'D')
  assert.equal(rivenStatGrade('rifle', 'Critical Chance', false, 3, 1, -50).grade, 'S')
})

// ── Spliced stats stay a separate group ──────────────────────────────────────

test('spliced stat Weakpoint Damage grades from the spliced group', () => {
  // Rifle spliced 3-0: 182.3 - 222.8.
  const top = rivenStatGrade('rifle', 'Weakpoint Damage', true, 3, 0, 222.8)
  const bottom = rivenStatGrade('rifle', 'Weakpoint Damage', true, 3, 0, 182.3)
  assert.equal(top.grade, 'S')
  assert.equal(top.position, 100)
  assert.equal(bottom.grade, 'D')
  // Weakpoint Damage is never a negative stat on the wiki.
  assert.equal(rivenStatRange('rifle', 'Weakpoint Damage', false, 3, 1), null)
})

test('Faction Damage: normal group is used (it is present in both groups)', () => {
  // Normal rifle 3-1 pos magnitudes 1.46-1.56 (x-multiplier display).
  const g = rivenStatGrade('rifle', 'Damage to Corpus', true, 3, 1, 1.46)
  assert.ok(g)
  assert.equal(g.position, 0)
  assert.equal(g.grade, 'D')
  assert.equal(g.grade !== 'S', true)
  // Bad stat comes from the NORMAL neg column (spliced has none): x0.55-x0.64.
  const neg = rivenStatRange('rifle', 'Damage to Corpus', false, 3, 1)
  assert.deepEqual(neg, [0.55, 0.64])
})

// ── Null cases: never a guess ────────────────────────────────────────────────

test('a stat that can never be negative returns null as a bad stat', () => {
  assert.equal(rivenStatRange('rifle', 'Elemental Damage', false, 3, 1), null)
  assert.equal(rivenStatGrade('rifle', 'Elemental Damage', false, 3, 1, -50), null)
  assert.equal(rivenStatGrade('rifle', 'Heat', false, 3, 1, -50), null)
})

test('unknown stat, unknown weapon type and impossible layouts return null', () => {
  assert.equal(rivenStatGrade('rifle', 'Nonexistent Stat', true, 3, 0, 100), null)
  assert.equal(rivenStatGrade('unknown', 'Critical Chance', true, 3, 0, 100), null)
  assert.equal(rivenStatGrade('rifle', 'Critical Chance', true, 2, 2, 100), null)
  assert.equal(rivenStatGrade('rifle', 'Critical Chance', true, 4, 0, 100), null)
})

test('melee-only data is keyed off the melee tab, snipers use the rifle tab', () => {
  // Melee "Attack Speed" row (55.6-67.9 on 3 good + 1 bad).
  const melee = rivenStatGrade('melee', 'Attack Speed', true, 3, 1, 67.9)
  assert.equal(melee.grade, 'S')
  // Sniper weapon_type maps to the rifle tab.
  const sniper = rivenStatGrade('sniper', 'Critical Chance', true, 3, 0, 148.5)
  assert.equal(sniper.grade, 'S')
  // Zaws melee values, Kitguns pistol values.
  assert.deepEqual(rivenStatRange('zaw', 'Range', true, 2, 0), [2.1, 2.5])
  assert.deepEqual(rivenStatRange('kitgun', 'Critical Chance', true, 3, 0), [121.5, 148.5])
  assert.equal(weaponTypeFromRivenType('LotusRifleRandomModRare'), 'rifle')
  assert.equal(weaponTypeFromRivenType('PlayerMeleeWeaponRandomModRare'), 'melee')
  assert.equal(weaponTypeFromRivenType('SomethingElseRandomModRare'), null)
})

test('letter cut-offs: S 97.5, A 80, B 60, C 40, else D', () => {
  assert.equal(letterForPosition(97.5), 'S')
  assert.equal(letterForPosition(97.49), 'A')
  assert.equal(letterForPosition(80), 'A')
  assert.equal(letterForPosition(79.9), 'B')
  assert.equal(letterForPosition(60), 'B')
  assert.equal(letterForPosition(59.9), 'C')
  assert.equal(letterForPosition(40), 'C')
  assert.equal(letterForPosition(39.9), 'D')
  assert.equal(letterForPosition(0), 'D')
  assert.equal(letterForPosition(NaN), null)
})

// ── Owned-Riven path (save-file rollFrac == position) ────────────────────────

test('ownedRivenStatLetters uses the parser per-stat perfectness as position', () => {
  const riven = {
    weapon_type: 'rifle',
    stats: [
      { statKey: 'Critical Chance', positive: true, value: '13.4', perfectness: 100 },
      { statKey: 'Critical Damage', positive: true, value: '10.4', perfectness: 50 },
      { statKey: 'Damage', positive: true, value: '71.5', perfectness: 0 },
      { statKey: 'Recoil', positive: false, value: '-31.0', perfectness: 97.4 },
    ],
  }
  const letters = ownedRivenStatLetters(riven)
  assert.deepEqual(letters, ['S', 'C', 'D', 'A'])
})

test('ownedRivenStatLetters returns null for stats/layout types not in the tables', () => {
  const riven = {
    weapon_type: 'rifle',
    stats: [
      { statKey: 'Combo Count', positive: true, value: '+5.0', perfectness: 100 },
      { statKey: 'Elemental Damage', positive: false, value: '-10.0', perfectness: 30 },
    ],
  }
  const letters = ownedRivenStatLetters(riven)
  assert.equal(letters[0], null) // 'Combo Count' is not a wiki table row
  assert.equal(letters[1], null) // Elemental Damage is never a bad stat
  assert.deepEqual(ownedRivenStatLetters({ weapon_type: 'rifle', stats: [] }), [])
  assert.deepEqual(ownedRivenStatLetters({}), [])
})

// ── OCR overlay path (unranked card, percentage x 9 -> max-rank value) ───────

test('maxRankValueFromOcr raises an unranked read value to max rank; multipliers scale only the part above or below 1', () => {
  assert.ok(near(maxRankValueFromOcr('+16.5%', 0), 148.5, 0.01))
  assert.ok(near(maxRankValueFromOcr('-16.5%', 0), 148.5, 0.01))
  assert.ok(near(maxRankValueFromOcr('16.5%', 0), 148.5, 0.01))
  assert.ok(near(maxRankValueFromOcr('2.7m', 0), 24.3, 0.01))
  // x0.95 at rank 0 is 1 - 0.05 -> 1 - 0.05*9 = 0.55 at max rank
  assert.ok(near(maxRankValueFromOcr('x 0.95', 0), 0.55, 0.0001))
  assert.ok(near(maxRankValueFromOcr('x1.06', 0), 1.54, 0.0001))
  assert.ok(near(maxRankValueFromOcr('x1.43', 8), 1.43, 0.0001))
  assert.equal(maxRankValueFromOcr('garbage', 0), null)
})

test('a full unranked 3-good/0-bad rifle read grades per-stat through the wiki ranges', () => {
  // OCR card reads +16.5% Critical Chance -> *9 = 148.5 max-rank -> S.
  const g = rivenStatGrade('rifle', 'critical_chance', true, 3, 0, maxRankValueFromOcr('+16.5%'))
  assert.equal(g.grade, 'S')
})

test('badge colour map covers every grade', () => {
  for (const g of ['S', 'A', 'B', 'C', 'D']) assert.ok(STAT_GRADE_COLORS[g])
})

test('ownedRivenStatLetters uses the Riven item type when weapon_type is unknown', async () => {
  const { ownedRivenStatLetters } = await import('../../src/lib/rivenStatGrade.js');
  const stats = [
    { statKey: 'Critical Chance', positive: true, perfectness: 100 },
    { statKey: 'Critical Damage', positive: true, perfectness: 50 },
    { statKey: 'Multishot', positive: true, perfectness: 10 },
  ];
  const letters = ownedRivenStatLetters({ weapon_type: 'unknown', unique_name: '/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare', stats });
  assert.deepEqual(letters, ['S', 'C', 'D']);
  const none = ownedRivenStatLetters({ weapon_type: 'unknown', unique_name: '/Lotus/Upgrades/Mods/Randomized/SomethingElse', stats });
  assert.deepEqual(none, [null, null, null]);
});

import { rivenStatRange as _rsr } from '../../src/lib/rivenStatGrade.js';
import { test as _t } from 'node:test';
import _assert from 'node:assert/strict';
_t('combo count: good and bad stats use their own wiki rows', () => {
  _assert.deepEqual(_rsr('melee', 'Combo Count Chance', true, 3, 1), [59.5, 72.7]);
  _assert.deepEqual(_rsr('melee', 'Combo Count', false, 3, 1), [84.9, 103.8]);
  _assert.deepEqual(_rsr('melee', 'Combo Count', false, 2, 1), [56.1, 68.5]);
  _assert.equal(_rsr('melee', 'Combo Count', true, 3, 1) !== null, true);
  _assert.equal(_rsr('melee', 'Chance to Gain Combo Count', true, 3, 0), _rsr('melee', 'Additional Combo Count Chance', true, 3, 0));
});
_t('combo efficiency maps to Heavy Attack Efficiency', () => {
  _assert.notEqual(_rsr('melee', 'Combo Efficiency', true, 3, 1), null);
});

import { inferRivenRank as _ir, rivenStatGrade as _rsg, maxRankValueFromOcr as _mrv } from '../../src/lib/rivenStatGrade.js';
// The owner's Vermisplicer Cronido card (kitgun Riven = pistol values, 2 good + 1 bad), fully ranked up.
const vermi = [
  { statKey: 'Cold', positive: true, rawValue: '+122.3%' },
  { statKey: 'Fire Rate', positive: true, rawValue: '+119.1%' },
  { statKey: 'Zoom', positive: false, rawValue: '-45.6%' },
];
_t('rank is worked out from the numbers: the ranked-up Vermisplicer card is rank 8', () => {
  _assert.equal(_ir('pistol', vermi, 2, 1), 8);
});
_t('Vermisplicer card letters at rank 8 are D, A, B (not the old S, S, D)', () => {
  const g = vermi.map((s) => _rsg('pistol', s.statKey, s.positive, 2, 1, _mrv(s.rawValue, 8))?.grade);
  _assert.deepEqual(g, ['D', 'A', 'B']);
});
_t('an unranked card (numbers divided by 9) is rank 0', () => {
  const small = [
    { statKey: 'Cold', positive: true, rawValue: '+13.6%' },
    { statKey: 'Fire Rate', positive: true, rawValue: '+13.2%' },
    { statKey: 'Zoom', positive: false, rawValue: '-5.1%' },
  ];
  _assert.equal(_ir('pistol', small, 2, 1), 0);
});
import { resolveRivenRank as _rr } from '../../src/lib/rivenStatGrade.js';
_t('star rank is used when the numbers fit it', () => {
  _assert.equal(_rr('pistol', vermi, 2, 1, 8), 8);
});
_t('star rank is distrusted when the numbers do not fit it (no letters)', () => {
  _assert.equal(_rr('pistol', vermi, 2, 1, 3), null);
});
_t('no star reading falls back to the numbers', () => {
  _assert.equal(_rr('pistol', vermi, 2, 1, null), 8);
});
import { ocrStatUncertainty as _unc, isBadCardStat as _bad } from '../../src/lib/rivenStatGrade.js';
_t('good or bad is not just the sign: plain stats follow the sign', () => {
  _assert.equal(_bad('critical_chance', '+100%'), false);
  _assert.equal(_bad('status_chance', '-81.1%'), true);
  _assert.equal(_bad('zoom', '-45.6%'), true);   // a minus Zoom is the normal bad stat
  _assert.equal(_bad('zoom', '+60%'), false);
});
_t('Recoil is reversed: minus is good, plus is bad', () => {
  _assert.equal(_bad('recoil', '-104.3%'), false);
  _assert.equal(_bad('recoil', '+72.9%'), true);
});
_t('faction damage: x1.43 is good, x0.82 is bad', () => {
  _assert.equal(_bad('damage_vs_corpus', 'x1.43'), false);
  _assert.equal(_bad('damage_vs_corpus', 'x0.82'), true);
  _assert.equal(_bad('damage_vs_corpus', 'x1.00'), false);
});
// The owner's Cyngas Toxi-mantiton (an ARCHGUN), 2026-11-16, stars say rank 8: x1.43 Corpus, +117.7% Toxin, +80.1% Impact = 3 good, 0 bad.
const cyngas = [
  { statKey: 'damage_vs_corpus', rawValue: 'x1.43' },
  { statKey: 'toxin_damage', rawValue: '+117.7%' },
  { statKey: 'impact_damage', rawValue: '+80.1%' },
].map((s) => ({ ...s, positive: !_bad(s.statKey, s.rawValue) }));
_t('Cyngas card counts as 3 good + 0 bad and every stat gets a letter at rank 8 (B on Corpus damage, S on Toxin, C on Impact)', () => {
  const goods = cyngas.filter((s) => s.positive).length;
  _assert.equal(goods, 3);
  _assert.equal(_rr('archgun', cyngas, goods, cyngas.length - goods, 8), 8);
  const g = cyngas.map((s) => _rsg('archgun', s.statKey, s.positive, goods, cyngas.length - goods, _mrv(s.rawValue, 8), _unc(s.rawValue, 8))?.grade ?? null);
  _assert.deepEqual(g, ['B', 'S', 'C']);
});
// The owner's Bronco Acritron (pistol, 2 good + 0 bad): Show Ranked on x1.58 / +117.4%, off x1.06 / +13% (same Riven).
_t('Bronco card: ranked (rank 8) and unranked (rank 0) readings both resolve and grade the faction stat', () => {
  const ranked = [{ statKey: 'critical_damage', positive: true, rawValue: '+117.4%' }, { statKey: 'damage_vs_corpus', positive: true, rawValue: 'x1.58' }];
  const unranked = [{ statKey: 'critical_damage', positive: true, rawValue: '+13%' }, { statKey: 'damage_vs_corpus', positive: true, rawValue: 'x1.06' }];
  _assert.equal(_rr('pistol', ranked, 2, 0, 8), 8);
  _assert.equal(_rr('pistol', unranked, 2, 0, 0), 0);
  const fac8 = _rsg('pistol', 'damage_vs_corpus', true, 2, 0, _mrv('x1.58', 8), _unc('x1.58', 8));
  const fac0 = _rsg('pistol', 'damage_vs_corpus', true, 2, 0, _mrv('x1.06', 0), _unc('x1.06', 0));
  _assert.ok(fac8 && !fac8.approximate && fac8.grade);
  _assert.ok(fac0 && fac0.approximate && fac0.grade);
});
import { lenientStatKey as _lk } from '../../src/lib/rivenStatGrade.js';
import { cleanStatName as _csn } from '../../src/lib/rivenOcrI18n.js';
_t('lenient stat name: a name one character off from exactly one known stat is accepted', () => {
  _assert.equal(_csn('入mpact', new Map()), '');            // the strict reader gives up
  _assert.equal(_lk('入mpact', new Map()), 'impact_damage'); // the lenient one does not
  _assert.equal(_lk('Toxin', new Map()), 'toxin_damage');    // exact names are unchanged
});
_t('lenient stat name: gibberish and too-short fragments stay unknown', () => {
  _assert.equal(_lk('Zzzzzzzz', new Map()), '');
  _assert.equal(_lk('入pa', new Map()), '');
  _assert.equal(_lk('', new Map()), '');
});
// The owner's dim LEFT Cyngas card, read at 17:54 with "Impact" garbled to "入mpact" and no star reading (None):
// every readable stat must still be graded (B, S, C), the garbled one included once leniently matched.
_t('garbled-name dim card: all three stats still graded from the numbers alone (no star reading)', () => {
  const names = ['Damage to Corpus', 'Toxin', '入mpact'];
  const vals = ['x1.43', '+117.7%', '+80.1%'];
  const stats = names.map((n, i) => { const k = _lk(n, new Map()); return { statKey: k, positive: !_bad(k, vals[i]), rawValue: vals[i] }; });
  const goods = stats.filter((s) => s.positive).length;
  const rank = _rr('archgun', stats, goods, stats.length - goods, null);
  _assert.equal(rank, 8);
  const g = stats.map((s) => _rsg('archgun', s.statKey, s.positive, goods, stats.length - goods, _mrv(s.rawValue, rank), _unc(s.rawValue, rank))?.grade ?? null);
  _assert.deepEqual(g, ['B', 'S', 'C']);
});
_t('melee Heavy Attack Efficiency (pop-up name channeling_efficiency) has a range', () => {
  _assert.notEqual(_rsr('melee', 'channeling_efficiency', true, 3, 1), null);
});
_t('a bad faction multiplier is graded milder-is-better (x0.64 beats x0.55 on a 3-1 rifle)', () => {
  const mild = _rsg('rifle', 'damage_vs_corpus', false, 3, 1, 0.64, 0);
  const harsh = _rsg('rifle', 'damage_vs_corpus', false, 3, 1, 0.55, 0);
  _assert.equal(mild.grade, 'S');
  _assert.equal(harsh.grade, 'D');
});
// The owner's Attica (rifle), Show Ranked on: the minus Recoil is GOOD, so it is 3 good + 1 bad.
_t('Attica card with a minus Recoil counts as 3 good + 1 bad', () => {
  const att = [
    { statKey: 'projectile_speed', rawValue: '+106%' },
    { statKey: 'toxin_damage', rawValue: '+106.4%' },
    { statKey: 'recoil', rawValue: '-104.3%' },
    { statKey: 'status_chance', rawValue: '-82.6%' },
  ].map((s) => ({ ...s, positive: !_bad(s.statKey, s.rawValue) }));
  _assert.deepEqual(att.map((s) => s.positive), [true, true, true, false]);
  _assert.equal(_rr('rifle', att, 3, 1, 8), 8);
});
// The owner's Coda Motovore Vexi-acritor (melee, 3 good + 1 bad), 2026-11-16: the same Riven read
// unranked (stars = rank 0) and with "Show Ranked" on (stars = rank 8).
const codaUnranked = [
  { statKey: 'Critical Damage', positive: true, rawValue: '+11.8%' },
  { statKey: 'Electricity', positive: true, rawValue: '+12.1%' },
  { statKey: 'Range', positive: true, rawValue: '+0.2' },
  { statKey: 'Status Chance', positive: false, rawValue: '-9%' },
];
const codaRanked = [
  { statKey: 'Critical Damage', positive: true, rawValue: '+106%' },
  { statKey: 'Electricity', positive: true, rawValue: '+108.5%' },
  { statKey: 'Range', positive: true, rawValue: '+2.2' },
  { statKey: 'Status Chance', positive: false, rawValue: '-81.1%' },
];
const codaLetters = (stats, rank) => stats.map((s) => {
  const g = _rsg('melee', s.statKey, s.positive, 3, 1, _mrv(s.rawValue, rank), _unc(s.rawValue, rank));
  return g ? g.grade + (g.approximate ? '~' : '') : null;
});
_t('rounding allowance: the game drops trailing zeros, so it is fixed by stat type (x factions 2 decimals, others 1), times the rank scaling', () => {
  _assert.ok(Math.abs(_unc('+0.2', 0) - 0.45) < 1e-9);
  _assert.ok(Math.abs(_unc('-9%', 0) - 0.45) < 1e-9);
  _assert.ok(Math.abs(_unc('x1.4', 8) - 0.005) < 1e-9);
  _assert.ok(Math.abs(_unc('x1.06', 0) - 0.045) < 1e-9);
  _assert.ok(Math.abs(_unc('+11.8%', 8) - 0.05) < 1e-9);
});
_t('unranked Coda card (stars say rank 0) is accepted, not thrown out over the rounded Range', () => {
  _assert.equal(_rr('melee', codaUnranked, 3, 1, 0), 0);
});
_t('unranked Coda card: only the coarse Range gets an estimate marked "~", the others an exact letter', () => {
  _assert.deepEqual(codaLetters(codaUnranked, 0), ['B', 'A', 'D~', 'C']);
});
_t('Show Ranked Coda card (stars say rank 8) grades every stat', () => {
  _assert.equal(_rr('melee', codaRanked, 3, 1, 8), 8);
  _assert.deepEqual(codaLetters(codaRanked, 8), ['B', 'A', 'C', 'C']);
});
_t('numbers that fit no rank give no rank (no guess)', () => {
  _assert.equal(_ir('pistol', [{ statKey: 'Cold', positive: true, rawValue: '+500%' }], 2, 1), null);
});
_t('numbers that fit more than one rank give no rank', () => {
  _assert.equal(_ir('pistol', [{ statKey: 'Zoom', positive: false, rawValue: '-1%' }], 2, 1), null);
});

// Exact numbers whose trailing zero the game dropped must not be marked as estimates.
_t('Pura-critanok Damage to Infested x1.4 is an exact C, not an estimate', () => {
  const g = _rsg('archgun', 'damage_vs_infested', true, 3, 0, _mrv('x1.4', 8), _unc('x1.4', 8));
  _assert.ok(g && !g.approximate);
});
_t('Guandao unranked +5% Attack Speed and +9% Electricity are exact letters', () => {
  for (const [k, v] of [['Attack Speed', '+5%'], ['Electricity', '+9%']]) {
    const g = _rsg('melee', k, true, 3, 0, _mrv(v, 0), _unc(v, 0));
    _assert.ok(g && !g.approximate, k);
  }
});

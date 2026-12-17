import rivenRanges from '../data/rivenRanges.js';
import { STAT_TO_PRICER, cleanStatName } from './rivenOcrI18n.js';

//
// Per-stat letter grades (TASK-11), separate from rivenGrader.js's overall
// S-A-B-C-D card grade. While the overall grade asks "how good is this whole
// Riven for its weapon", this module asks "how good is THIS ONE ROLL of THIS
// ONE stat", using the official wiki max-rank range tables (Riven Mods page,
// 2026-11-15 copy in tests/fixtures/riven_tables_live.json) for the stat on
// the Riven's own layout (2 or 3 positives, 0 or 1 negative).
//
// The same displayed percentage means very different things per layout: e.g.
// +100% Critical Chance tops out a Rifle 3-good/0-bad Riven (range 121.5% -)
// but is far below the 2-good/1-bad range (200.5% - 245.0%).
//
// These letters deliberately do NOT use the per-weapon Riven disposition
// number: disposition was retired from the game and would only rescale every
// stat proportionally (it cancels inside a range comparison).

// App convention for a maxed Riven (RivenCard maxRank and the rank scaling in
// rivenStatValue below): rank 8, so an unranked (rank 0) card's displayed
// value is 9x smaller than its max-rank value.
export const RIVEN_MAX_RANK = 8;

// App weapon_type vocabulary (inventoryParser.js rivenWeaponType) -> wiki
// tab. The wiki itself: Kitguns use their weapon class's values (Kitguns are
// pistol-class), Zaws are melee. Snipers are long guns -> the rifle tab.
// Robotic/sentinel weapons would need their associated weapon's class, which
// the app does not identify for rivens, so they fall through and get no
// letter.
const WEAPON_TYPE_TO_TABLE = {
  rifle: 'rifle',
  sniper: 'rifle',
  shotgun: 'shotgun',
  pistol: 'pistol',
  kitgun: 'pistol',
  melee: 'melee',
  zaw: 'melee',
  archgun: 'archgun',
};

// Riven type from src-tauri/src/riven_math.rs get_riven_base_data ->
// weapon-type key. Used by the OCR overlay, whose only weaponClass signal is
// the weapon's resolved riven_type.
const RIVEN_TYPE_TO_WEAPON_TYPE = {
  LotusRifleRandomModRare: 'rifle',
  LotusShotgunRandomModRare: 'shotgun',
  LotusPistolRandomModRare: 'pistol',
  LotusArchgunRandomModRare: 'archgun',
  PlayerMeleeWeaponRandomModRare: 'melee',
  LotusModularMeleeRandomModRare: 'melee',
  LotusModularPistolRandomModRare: 'pistol',
};

export function weaponTypeFromRivenType(rivenType) {
  return RIVEN_TYPE_TO_WEAPON_TYPE[rivenType] ?? null;
}

// The wiki table's attribute names vs the app's English stat keys
// (RIVEN_STAT_MAP vocabulary) and the pricer's keys (what cleanStatName
// returns to the overlay). Candidates are tried in order against the weapon
// type's own table, so the same aliases resolve correctly per type (e.g.
// melee's "Attack Speed" row vs the other tabs' "Rate of Fire"; the melee
// tab's "Critical Chance (x2 for Heavy Attacks)"). Wiki rows listed only
// under an alias apply as the wiki has them: the tabs have a combined
// "Physical Damage" row covering Impact/Puncture/Slash, and "Elemental Damage"
// covering Heat/Cold/Toxin/Electricity.
const NAME_ALIASES = {
  // English stat keys (inventoryParser RIVEN_STAT_MAP values)
  'Damage': ['Damage'],
  'Melee Damage': ['Melee Damage'],
  'Critical Chance': ['Critical Chance', 'Critical Chance (x2 for Heavy Attacks)'],
  'Critical Damage': ['Critical Damage'],
  'Attack Speed': ['Attack Speed', 'Rate of Fire'],
  'Fire Rate': ['Rate of Fire', 'Attack Speed'],
  'Status Chance': ['Status Chance'],
  'Status Duration': ['Status Duration'],
  'Range': ['Range'],
  'Puncture': ['Physical Damage', 'Puncture'],
  'Slash': ['Physical Damage', 'Slash'],
  'Impact': ['Physical Damage', 'Impact'],
  'Heat': ['Elemental Damage', 'Heat'],
  'Cold': ['Elemental Damage', 'Cold'],
  'Electricity': ['Elemental Damage', 'Electricity'],
  'Toxin': ['Elemental Damage', 'Toxin'],
  'Recoil': ['Recoil'],
  'Reload Speed': ['Reload Speed'],
  'Magazine Capacity': ['Magazine Capacity'],
  'Ammo Maximum': ['Ammo Maximum'],
  'Initial Combo': ['Initial Combo'],
  'Combo Duration': ['Combo Duration'],
  // Two different wiki rows: 'Additional Combo Count Chance' (good only) and
  // 'Chance to Gain Combo Count' (bad only). Try both; good/bad picks the row.
  'Combo Count Chance': ['Additional Combo Count Chance', 'Chance to Gain Combo Count'],
  'Combo Count': ['Additional Combo Count Chance', 'Chance to Gain Combo Count'],
  'Chance to Gain Combo Count': ['Chance to Gain Combo Count', 'Additional Combo Count Chance'],
  // Game tag WeaponMeleeComboEfficiencyMod uses the MeleeComboHeavyEfficiency text
  'Combo Efficiency': ['Heavy Attack Efficiency'],
  'Finisher Damage': ['Finisher Damage'],
  'Projectile Speed': ['Projectile Speed'],
  'Multishot': ['Multishot'],
  'Punch Through': ['Punch Through'],
  'Zoom': ['Zoom'],
  'Slide Crit Chance': ['Critical Chance for Slide Attack'],
  'Damage to Corpus': ['Faction Damage'],
  'Damage to Grineer': ['Faction Damage'],
  'Damage to Infested': ['Faction Damage'],
  // Pricer keys (rivenOcrI18n STAT_TO_PRICER values, used by the overlay)
  'critical_chance': ['Critical Chance', 'Critical Chance (x2 for Heavy Attacks)'],
  'critical_damage': ['Critical Damage'],
  'base_damage_/_melee_damage': ['Damage', 'Melee Damage'],
  'fire_rate_/_attack_speed': ['Rate of Fire', 'Attack Speed'],
  'status_chance': ['Status Chance'],
  'status_duration': ['Status Duration'],
  'range': ['Range'],
  'puncture_damage': ['Physical Damage', 'Puncture'],
  'slash_damage': ['Physical Damage', 'Slash'],
  'impact_damage': ['Physical Damage', 'Impact'],
  'heat_damage': ['Elemental Damage', 'Heat'],
  'cold_damage': ['Elemental Damage', 'Cold'],
  'electric_damage': ['Elemental Damage', 'Electricity'],
  'toxin_damage': ['Elemental Damage', 'Toxin'],
  'reload_speed': ['Reload Speed'],
  'magazine_capacity': ['Magazine Capacity'],
  'ammo_maximum': ['Ammo Maximum'],
  'punch_through': ['Punch Through'],
  'projectile_speed': ['Projectile Speed'],
  'multishot': ['Multishot'],
  'channeling_damage': ['Initial Combo'],
  'combo_duration': ['Combo Duration'],
  'finisher_damage': ['Finisher Damage'],
  'damage_vs_corpus': ['Faction Damage'],
  'damage_vs_grineer': ['Faction Damage'],
  'damage_vs_infested': ['Faction Damage'],
  'recoil': ['Recoil'],
  'critical_chance_on_slide_attack': ['Critical Chance for Slide Attack'],
  // The game's tag WeaponMeleeComboEfficiencyMod uses the "Heavy Attack Efficiency" text
  // (MeleeComboHeavyEfficiency); that is the wiki's row name.
  'channeling_efficiency': ['Heavy Attack Efficiency'],
  'zoom': ['Zoom'],
  'chance_to_gain_extra_combo_count': ['Additional Combo Count Chance', 'Chance to Gain Combo Count'],
  'chance_to_gain_combo_count': ['Chance to Gain Combo Count', 'Additional Combo Count Chance'],
};

function nameCandidates(statKey) {
  const key = String(statKey ?? '').trim();
  if (!key) return [];
  return NAME_ALIASES[key] || [key];
}

function layoutKey(goods, bads) {
  const key = `${Number(goods)}-${Number(bads)}`;
  return ['3-1', '2-1', '3-0', '2-0'].includes(key) ? key : null;
}

/**
 * The wiki min/max magnitudes for one stat on one layout, or null when the
 * weapon type, stat or layout is not in the tables. Normal-group entries are
 * preferred; a stat that exists ONLY in the spliced group (the app cannot
 * otherwise identify spliced stats) uses that group.
 */
export function rivenStatRange(weaponType, statKey, isGood, goods, bads) {
  const table = WEAPON_TYPE_TO_TABLE[weaponType];
  const layout = layoutKey(goods, bads);
  if (!table || !layout) return null;
  const kind = isGood ? 'pos' : 'neg';
  const typeData = rivenRanges.weaponTypes[table];
  if (!typeData) return null;
  for (const name of nameCandidates(statKey)) {
    const cell = typeData.normal?.[name]?.[layout]?.[kind]
      ?? typeData.spliced?.[name]?.[layout]?.[kind];
    if (cell) return cell;
  }
  return null;
}

// Stats the game prints as a plain one-decimal number with no % sign, plus
// the one that adds the "s" unit. From the wiki tables' own magnitudes
// (melee Range 1.6-3.2, Combo Duration 6.6-13.2 s, Punch Through ~3 m) and
// the game's display (TASK-127 readings: "+0.2 Range", "+7.4s"). Everything
// not in this set and not a faction multiplier is a percentage.
const FLAT_ONE_DP_STATS = new Set(['Range', 'Punch Through', 'Combo Duration', 'Initial Combo']);

export function isFactionDamageKey(statKey) {
  return nameCandidates(statKey).includes('Faction Damage');
}

export function isPercentRivenStat(statKey) {
  return !isFactionDamageKey(statKey) && !FLAT_ONE_DP_STATS.has(statKey);
}

/**
 * THE one shared value function (TASK-128). From a saved fingerprint roll
 * (`roll` = the fingerprint Value divided by 0x3FFFFFFF, a 0-1 fraction) it
 * computes the same number the game prints:
 *   value at full rank = min + roll x (max - min)   (same for buffs AND curses
 *   - do not flip the roll for curses), already the wiki's display units;
 *   at rank r: that x (r + 1) / 9.
 * Faction damage holds multipliers in the table ("x1.43"): scaling applies
 * only to the part above or below 1, so at rank r the multiplier is
 *   1 + (full - 1) x (r + 1) / 9.
 * Returns the rank-scaled number for ONE stat, or null when the stat has no
 * wiki range row (callers must show no number rather than guess).
 */
export function rivenStatValue(weaponType, statKey, isGood, goods, bads, roll, rank = RIVEN_MAX_RANK) {
  const cell = rivenStatRange(weaponType, statKey, isGood, goods, bads);
  if (!cell) return null;
  const [min, max] = cell;
  const scaled = (rank + 1) / (RIVEN_MAX_RANK + 1);
  if (isFactionDamageKey(statKey)) {
    // A BAD faction stat is a multiplier below 1 (the wiki range is e.g.
    // x0.55 to x0.64) and a bigger roll means MORE harm, i.e. a SMALLER
    // multiplier, so its range runs from the top down. Confirmed on a real
    // card: a saved roll of 0.959 prints x0.56 in the game (x0.55 to x0.56 once
    // the wiki's two-decimal endpoints are allowed for; the other direction
    // gives x0.64). A good faction stat runs from the bottom up as usual.
    const fullMultiplier = isGood ? min + roll * (max - min) : max - roll * (max - min);
    return 1 + (fullMultiplier - 1) * scaled;
  }
  return (min + roll * (max - min)) * scaled;
}

/**
 * The same value as the game prints it:
 *   - good Recoil (a buff) shows a MINUS sign, a Recoil curse a plus
 *     (isBadCardStat's rule); every other stat: buff plus, curse minus;
 *   - percentages: one decimal, trailing ".0" dropped ("+106%", "+106.4%");
 *   - faction multipliers: "x" + two decimals, trailing zeros dropped
 *     ("x1.4", "x1.43", "x0.56");
 *   - flat stats (Range, Punch Through, Initial Combo, Combo Duration):
 *     plain number, one decimal; Combo Duration ends in "s".
 * Returns null when the stat has no wiki range row.
 */
export function rivenStatText(weaponType, statKey, isGood, goods, bads, roll, rank = RIVEN_MAX_RANK) {
  const value = rivenStatValue(weaponType, statKey, isGood, goods, bads, roll, rank);
  if (value == null) return null;
  if (isFactionDamageKey(statKey)) {
    return 'x' + trimTrailingZeros(value.toFixed(2));
  }
  const sign = statKey === 'Recoil' ? (isGood ? '-' : '+') : (isGood ? '+' : '-');
  const magnitude = Math.abs(value).toFixed(1);
  if (statKey === 'Combo Duration') return `${sign}${magnitude}s`;
  if (FLAT_ONE_DP_STATS.has(statKey)) return `${sign}${magnitude}`;
  return `${sign}${magnitude.replace(/\.0$/, '')}%`;
}

function trimTrailingZeros(text) {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

// 0-100 position inside a wiki range (clamped), already reversed so a
// SMALLER harmful number on a bad stat scores higher.
export function positionInRange(cell, isGood, value) {
  const magnitude = Math.abs(Number(value));
  if (!Number.isFinite(magnitude)) return null;
  const [min, max] = cell;
  if (!(max > min)) return null;
  const frac = Math.min(1, Math.max(0, (magnitude - min) / (max - min)));
  return Math.round((isGood ? frac : 1 - frac) * 1000) / 10;
}

/** Same cut-offs the overall grade uses for perfectness (97.5 = god roll). */
export function letterForPosition(position) {
  if (!Number.isFinite(position)) return null;
  if (position >= 97.5) return 'S';
  if (position >= 80) return 'A';
  if (position >= 60) return 'B';
  if (position >= 40) return 'C';
  return 'D';
}

// Shared badge colours for per-stat letters (same scheme as the overall
// grade badge in RivenCard.jsx).
export const STAT_GRADE_COLORS = {
  S: 'bg-yellow-400 text-black',
  A: 'bg-green-500 text-white',
  B: 'bg-blue-500 text-white',
  C: 'bg-zinc-500 text-white',
  D: 'bg-red-500 text-white',
};

/**
 * Grade one stat roll from a max-rank-equivalent value in the wiki's display
 * units. Returns { position, grade, approximate }, or null when the stat or
 * layout is not in the tables - never a guess about WHICH range applies.
 *
 * `uncertainty` is how far the read number can be off because the card rounds
 * it (ocrStatUncertainty). When that is more than about a letter's width of
 * the range (e.g. "+0.2" Range on an unranked card, where the true value is
 * anywhere in 0.15-0.25), the letter is an estimate: the middle of the values
 * that are both possible and inside the wiki range, flagged approximate.
 */
export function rivenStatGrade(weaponType, statKey, isGood, goods, bads, value, uncertainty = 0) {
  const cell = rivenStatRange(weaponType, statKey, isGood, goods, bads);
  if (!cell) return null;
  const [min, max] = cell;
  const approximate = uncertainty > (max - min) * 0.15;
  let at = Math.abs(Number(value));
  if (approximate && Number.isFinite(at)) {
    const lo = Math.min(max, Math.max(min, at - uncertainty));
    const hi = Math.min(max, Math.max(min, at + uncertainty));
    at = (lo + hi) / 2;
  }
  // A faction damage curse is a multiplier below 1 (x0.55 hurts more than
  // x0.64), so for it a HIGHER number is the milder, better roll - the opposite
  // of the percentage curses, where a smaller magnitude is better.
  const higherIsBetter = isGood || isFactionDamageKey(statKey);
  const position = positionInRange(cell, higherIsBetter, at);
  if (position == null) return null;
  return { position, grade: letterForPosition(position), approximate };
}

/**
 * Owned-Riven path. The save file stores each roll as a fraction (rollFrac)
 * between its lowest and highest possible value; inventoryParser.js already
 * exposes that per stat as `perfectness` (reversed for curses, so 100 =
 * best). The wiki range is linear in exactly that fraction - the per-weapon
 * disposition number cancels out - so the stored fraction IS the position
 * inside the wiki range, whatever units the stat displays in.
 * Returns one letter per riven.stats entry (null = stat not in the tables
 * or no usable fraction), aligned with the stats array.
 */
export function ownedRivenStatLetters(riven) {
  const stats = riven?.stats;
  if (!stats?.length) return [];
  const goods = stats.filter((s) => s.positive).length;
  const bads = stats.length - goods;
  // The parser guesses weapon_type from the weapon's own path and says
  // 'unknown' for many weapons (Grimoire, Shedu, Spira, Cyngas...). The Riven's
  // own item type (e.g. LotusRifleRandomModRare) always names its weapon class,
  // so use that whenever weapon_type has no table.
  const weaponType = WEAPON_TYPE_TO_TABLE[riven.weapon_type]
    ? riven.weapon_type
    : (weaponTypeFromRivenType(String(riven.unique_name ?? '').split('/').pop()) ?? riven.weapon_type);
  return stats.map((s) => {
    const cell = rivenStatRange(weaponType, s.statKey, s.positive, goods, bads);
    if (!cell) return null;
    const position = Number(s.perfectness);
    if (!Number.isFinite(position)) return null;
    return letterForPosition(Math.min(100, Math.max(0, position)));
  });
}

/**
 * OCR-overlay path. A live pop-up Riven is read as displayed percentages on
 * a card of unknown rank, so raise the read value to its max-rank equivalent
 * before it is matched against the wiki ranges (ranks 0 and 8 keep the old
 * 9 - rank scale's results). Multiplier-style values ("x 0.95") are a
 * different display domain (a reduction applied to 1, not proportional to
 * the roll): only the part above or below 1 grows with rank.
 */
export function maxRankValueFromOcr(rawValue, rank = 0) {
  const text = String(rawValue ?? '').trim();
  if (/^x/i.test(text)) {
    // Faction damage multiplier ("x1.43"): the game applies (1 + v) and only v
    // grows with rank. So scale the part above or below 1, not the whole
    // number. Returns the full-rank multiplier.
    const m = parseFloat(text.replace(/^x/i, ''));
    if (!Number.isFinite(m)) return null;
    return 1 + (m - 1) * (RIVEN_MAX_RANK + 1) / (rank + 1);
  }
  const num = parseFloat(text.replace(/[+,%]|\s|[ms]$/gi, ''));
  if (!Number.isFinite(num)) return null;
  return Math.abs(num) * (RIVEN_MAX_RANK + 1) / (rank + 1);
}

// Plain edit distance, stopping early once it is clearly above `limit`.
function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, row[j]);
    }
    if (rowMin > limit) return limit + 1;
    prev = row;
  }
  return prev[b.length];
}

/**
 * Stat key for a read stat name, for LETTERS only. The strict reader
 * (cleanStatName) gives '' for a name it does not know, e.g. "Impact" read as
 * "入mpact" when the stat's small icon is misread as the first letter. For the
 * letter, accept a name that is ONE character away from exactly one known
 * stat name (ignoring symbols and case). Price estimates keep using the strict
 * reader, so a near miss can never produce a guessed price.
 */
export function lenientStatKey(rawName, aliases) {
  const strict = cleanStatName(rawName, aliases);
  if (strict) return strict;
  const letters = String(rawName ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (letters.length < 5) return '';
  const keys = new Set();
  for (const [english, key] of Object.entries(STAT_TO_PRICER)) {
    const target = english.toLowerCase().replace(/[^a-z]/g, '');
    if (editDistance(letters, target, 1) <= 1) keys.add(String(key).toLowerCase().replace(/\s+/g, '_'));
  }
  return keys.size === 1 ? [...keys][0] : '';
}

/**
 * Is this read stat the Riven's BAD stat (curse)? Not simply "starts with a
 * minus". From the wiki's range tables (all five weapon tabs) and the game's own
 * data, the signs run the usual way (plus = good, minus = bad) for every stat
 * EXCEPT:
 *  - Recoil: less recoil is better, so a minus is good and a plus is bad;
 *  - faction damage ("x1.43"): a multiplier, 1 or more is good, below 1 is bad.
 * (A minus Zoom is the normal bad stat, even though it is the curse players
 * like most - that preference belongs to the overall grade.)
 * statKey is the pricer key from cleanStatName (e.g. 'recoil').
 */
export function isBadCardStat(statKey, rawValue) {
  const text = String(rawValue ?? '').trim();
  if (/^x/i.test(text)) {
    const n = parseFloat(text.replace(/^x/i, ''));
    return Number.isFinite(n) ? n < 1 : true;
  }
  const negative = text.startsWith('-');
  return statKey === 'recoil' ? !negative : negative;
}

/**
 * A Riven's displayed numbers grow with its rank (rank 0 shows 1/9 of the
 * rank-8 numbers) and the pop-up cannot read the rank off the card. So try
 * every rank 0-8: scale the read numbers up to their rank-8 equivalent and
 * keep the ranks where EVERY gradable stat lands inside its wiki range (a
 * small allowance for display rounding). Returns the rank only when exactly
 * one rank fits; otherwise null (no guess).
 * stats: [{ statKey, positive, rawValue }]
 */
export function inferRivenRank(weaponType, stats, goods, bads) {
  const fits = [];
  for (let rank = 0; rank <= RIVEN_MAX_RANK; rank++) {
    const f = statsFitRank(weaponType, stats, goods, bads, rank);
    if (f.ok && f.usable > 0) fits.push(rank);
  }
  return fits.length === 1 ? fits[0] : null;
}

/**
 * How far off a read number can be once raised to full rank. The card rounds
 * each number to a few digits (e.g. "+0.2", "-9%", "+11.8%"), so the true value
 * is up to half of the last digit away, and raising a low-rank number to full
 * rank multiplies that error by the same amount (9x at rank 0).
 * The game drops trailing zeros ("x1.4" is x1.40, "+5%" is 5.0), so the digits
 * on screen do not show the real precision. It is fixed by stat type instead:
 * faction multipliers to 2 decimals, everything else to 1 decimal.
 */
export function ocrStatUncertainty(rawValue, rank = 0) {
  const text = String(rawValue ?? '');
  if (!/\d/.test(text)) return 0;
  const step = /^\s*x/i.test(text) ? 0.01 : 0.1;
  return (step / 2) * (RIVEN_MAX_RANK + 1) / (rank + 1);
}

// Do all gradable stats land inside their wiki range when read at this rank?
// A stat may be off by its rounding error (ocrStatUncertainty), so that much
// is allowed on top of a small margin.
function statsFitRank(weaponType, stats, goods, bads, rank) {
  let usable = 0;
  for (const s of stats) {
    const cell = rivenStatRange(weaponType, s.statKey, s.positive, goods, bads);
    const value = maxRankValueFromOcr(s.rawValue, rank);
    if (!cell || value == null) continue;
    usable++;
    const [min, max] = cell;
    const slack = Math.max((max - min) * 0.015, ocrStatUncertainty(s.rawValue, rank));
    if (value < min - slack || value > max + slack) return { ok: false, usable };
  }
  return { ok: true, usable };
}

/**
 * The rank to grade the card at. The row of stars under the card gives it
 * directly (starRank, 0-8, from the card reading); the numbers are only a
 * cross-check - if they do not fit the wiki ranges at that rank, the reading
 * is distrusted and no rank (so no letters) comes back. With no star reading
 * (null), fall back to working the rank out from the numbers alone.
 */
export function resolveRivenRank(weaponType, stats, goods, bads, starRank) {
  if (Number.isInteger(starRank) && starRank >= 0 && starRank <= RIVEN_MAX_RANK) {
    return statsFitRank(weaponType, stats, goods, bads, starRank).ok ? starRank : null;
  }
  return inferRivenRank(weaponType, stats, goods, bads);
}

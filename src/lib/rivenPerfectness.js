import { invoke } from './logging/tauri.js';
import { weaponTypeFromRivenType, rivenStatGrade, maxRankValueFromOcr } from './rivenStatGrade.js';

const baseDataPromises = new Map();

/** Fetch (and cache) the weapon class for one weapon. */
export function getRivenBaseData(weaponNameEn) {
  if (!weaponNameEn) return Promise.resolve(null);
  if (!baseDataPromises.has(weaponNameEn)) {
    baseDataPromises.set(
      weaponNameEn,
      invoke('get_riven_base_data', { weaponName: weaponNameEn }).catch(() => null)
    );
  }
  return baseDataPromises.get(weaponNameEn);
}

/** Score the readable stats using the same ranges as their letters. */
export function computeRivenPerfectness(baseData, stats, rank = 0) {
  const weaponType = weaponTypeFromRivenType(baseData?.riven_type);
  if (!weaponType || !stats?.length) return null;
  const goods = stats.filter(s => s.positive).length;
  const bads = stats.length - goods;
  const positions = stats.map(s => {
    const value = maxRankValueFromOcr(s.rawValue, rank);
    return value == null ? null : rivenStatGrade(weaponType, s.statKey, s.positive, goods, bads, value)?.position;
  }).filter(Number.isFinite);
  if (!positions.length) return null;
  return Math.round(positions.reduce((a, b) => a + b, 0) / positions.length * 10) / 10;
}

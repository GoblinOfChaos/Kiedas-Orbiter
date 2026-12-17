/**
 * Inventory search matching: a search looks at what is printed on the card
 * (title, type label, part names, exalted weapon names) but never at flavor
 * text. The description line is real effect text on mods and arcanes (so
 * "crit" works there) and flavor text on everything else, so it is only
 * searched for those two kinds. `words` is the lowercased list of search
 * words; every word must be found somewhere in that text.
 */
const EFFECT_TEXT_CATEGORIES = new Set(['mods', 'arcanes', 'Arcanes']);

export function itemMatchesSearch(item, words) {
  const parts = [
    item.name,
    item.weapon_type,
    item.vehicle_type,
    item.rarity,
    ...(item.components ?? []),
    ...(item.exaltedWeapons ?? []).map((w) => w?.name),
  ];
  if (EFFECT_TEXT_CATEGORIES.has(item.category)) parts.push(item.description);
  const text = parts.filter(Boolean).join('\n').toLowerCase();
  return words.every((word) => text.includes(word));
}

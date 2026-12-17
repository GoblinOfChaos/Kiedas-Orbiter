const INVENTORY_LISTS = [
  'all', 'warframes', 'weapons', 'companions', 'companion_weapons',
  'archweapons', 'vehicles', 'amps', 'arcanes_catalog', 'peely_pix',
  'consumables_catalog', 'landing_craft_catalog', 'railjack', 'resources',
  'prime_parts', 'parts',
];

export function buildInventoryAllTab(inventoryData) {
  const seen = new Set();
  const items = [];
  for (const list of INVENTORY_LISTS) {
    for (const item of inventoryData[list] ?? []) {
      if (item.category === 'rivens') continue;
      const key = item.unique_name?.replaceAll('/StoreItems/', '/');
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }
  return items;
}

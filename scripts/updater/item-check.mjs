#!/usr/bin/env node
// Item and relic check: compares the official item list (the Builder's bundle) and the
// official drop page's relic contents with the fan items list (checker only, owner's
// order 2026-12-16), and names everything only one side has.
//   node scripts/updater/item-check.mjs --bundle FILE --drop-page HTML [--fan-dir DIR] [--out FILE]
// Without --fan-dir the fan files are downloaded. Exit 0 = nothing only-fan, 4 = something.
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FAN_ITEMS_BASE = 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/'
export const FAN_ITEM_FILES = ['Arcanes', 'Arch-Gun', 'Arch-Melee', 'Archwing', 'Components', 'Fish', 'Gear', 'Glyphs',
  'Honoria', 'Melee', 'Misc', 'Mods', 'Pets', 'Primary', 'Railjack', 'Relics', 'Resources', 'Secondary',
  'SentinelWeapons', 'Sentinels', 'Sigils', 'Skins', 'Warframes']

const idKey = (un) => String(un || '').replace('/StoreItems/', '/').toLowerCase()
const nameKey = (name) => String(name || '').trim().toLowerCase()

// official: bundle entries { uniqueName, name }; fan: fan item records { uniqueName, name }.
export function compareItemLists(official, fan) {
  const officialIds = new Map()
  for (const e of official || []) if (e?.uniqueName) officialIds.set(idKey(e.uniqueName), e)
  const fanIds = new Map()
  for (const e of fan || []) if (e?.uniqueName) fanIds.set(idKey(e.uniqueName), e)
  const only = (a, b) => [...a].filter(([k]) => !b.has(k)).map(([, e]) => ({ uniqueName: e.uniqueName, name: e.name }))
    .sort((x, y) => x.uniqueName.localeCompare(y.uniqueName))
  return {
    onlyFan: only(fanIds, officialIds),
    onlyOfficial: only(officialIds, fanIds),
    shared: [...officialIds.keys()].filter((k) => fanIds.has(k)).length,
  }
}

export function officialRelicName(place) {
  const m = String(place || '').match(/^(.+?)\s+Relic\s*\(([^()]+)\)$/i)
  return m ? m[1] + ' ' + m[2] : null
}

// official: relicRewards rows { place, item } from the drop-page reader; fan: fan Relics.json records.
export function compareRelics(official, fan) {
  const officialRelics = new Map()
  for (const row of official || []) {
    const relic = officialRelicName(row?.place)
    if (!relic) continue
    if (!officialRelics.has(nameKey(relic))) officialRelics.set(nameKey(relic), { name: relic, items: new Map() })
    officialRelics.get(nameKey(relic)).items.set(nameKey(row.item), String(row.item).trim())
  }
  const fanRelics = new Map()
  for (const r of fan || []) {
    // General entries such as 'Lith Relic' have no refinement and are not real relics.
    if (!/\s(Intact|Exceptional|Flawless|Radiant)$/i.test(r?.name || '')) continue
    fanRelics.set(nameKey(r.name), { name: r.name.trim(), items: new Map((r.rewards || []).map((w) => [nameKey(w?.item?.name), String(w?.item?.name || '').trim()])) })
  }
  const contentsDiffer = []
  for (const [k, { name: relic, items }] of officialRelics) {
    const other = fanRelics.get(k)?.items
    if (!other) continue
    const onlyOfficial = [...items].filter(([k]) => !other.has(k)).map(([, n]) => n).sort()
    const onlyFan = [...other].filter(([k]) => !items.has(k)).map(([, n]) => n).sort()
    if (onlyOfficial.length || onlyFan.length) contentsDiffer.push({ relic, onlyOfficial, onlyFan })
  }
  return {
    onlyOfficial: [...officialRelics].filter(([k]) => !fanRelics.has(k)).map(([, r]) => r.name).sort(),
    onlyFan: [...fanRelics].filter(([k]) => !officialRelics.has(k)).map(([, r]) => r.name).sort(),
    contentsDiffer,
    shared: [...officialRelics.keys()].filter((k) => fanRelics.has(k)).length,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
  const bundleFile = arg('--bundle'); const page = arg('--drop-page'); const fanDir = arg('--fan-dir')
  if (!bundleFile || !page) { console.error('Usage: item-check.mjs --bundle FILE --drop-page HTML [--fan-dir DIR] [--out FILE]'); process.exit(2) }
  const { parseDropTablesHtml } = await import('../../src/lib/deDropTables/parse.js')
  const bundle = JSON.parse(await readFile(bundleFile, 'utf8'))
  const parsed = parseDropTablesHtml(await readFile(page, 'utf8'))
  const fanFile = async (name) => JSON.parse(fanDir
    ? await readFile(join(fanDir, name + '.json'), 'utf8')
    : await (await fetch(FAN_ITEMS_BASE + name + '.json')).text())
  const fanItems = []
  let fanRelics = []
  for (const name of FAN_ITEM_FILES) {
    const list = await fanFile(name)
    fanItems.push(...list)
    if (name === 'Relics') fanRelics = list
  }
  const items = compareItemLists(bundle.entries, fanItems)
  const relics = compareRelics(parsed.sections.relicRewards, fanRelics)
  const report = { checkedAt: new Date().toISOString(), items, relics }
  if (arg('--out')) await writeFile(arg('--out'), JSON.stringify(report, null, 1) + '\n')
  console.log('Items: ' + items.shared + ' in both, ' + items.onlyFan.length + ' only in the fan list, ' + items.onlyOfficial.length + ' only in the official files')
  for (const e of items.onlyFan.slice(0, 25)) console.log('  only fan: ' + (e.name || '?') + '  ' + e.uniqueName)
  console.log('Relics: ' + relics.shared + ' in both, ' + relics.onlyFan.length + ' only in the fan list, ' + relics.onlyOfficial.length + ' only on the official page, ' + relics.contentsDiffer.length + ' with different contents')
  for (const r of relics.onlyFan.slice(0, 15)) console.log('  only fan: ' + r)
  for (const r of relics.onlyOfficial.slice(0, 15)) console.log('  only official: ' + r)
  for (const r of relics.contentsDiffer.slice(0, 15)) console.log('  differs: ' + r.relic + ' official-only [' + r.onlyOfficial.join(', ') + '] fan-only [' + r.onlyFan.join(', ') + ']')
  process.exit(items.onlyFan.length || relics.onlyFan.length || relics.contentsDiffer.length ? 4 : 0)
}

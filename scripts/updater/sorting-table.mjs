// Sorting table: learned from where today's app places each item, so new
// items in a known official folder land in the same place without new code.
// Unknown or mixed folders give "unsorted" — never a guess.

// Lists that repeat items already shown in a more specific list.
const SUMMARY_LISTS = new Set(['all', 'weapons', 'companions', 'vehicles', 'robotics', 'craftable', 'extractors', 'prime_parts'])
const MIN_FOLDER_PARTS = 4 // e.g. /lotus/weapons/tenno/longguns
const MIN_PURITY = 0.9

export const norm = (key) => key.replaceAll('/StoreItems/', '/').toLowerCase()

// rows: [{ list, category }] — every list the app shows one item in.
export function pickPlace(rows) {
  for (const { list, category } of rows) {
    if (SUMMARY_LISTS.has(list) || list.startsWith('foundry_')) continue
    return list === 'mods_catalog' ? `mods:${category}` : list
  }
  // Shown only in the Foundry lists (blueprints and parts).
  const foundryTab = rows.find(({ list }) => list.startsWith('foundry_'))
  if (foundryTab) return foundryTab.list
  if (rows.some(({ list }) => list === 'craftable')) return 'foundry'
  // Shown only in a summary list (for example Prime parts): that list is its place.
  return rows.find(({ list }) => SUMMARY_LISTS.has(list) && list !== 'all')?.list ?? null
}

const folders = (key) => {
  const parts = norm(key).split('/').filter(Boolean)
  const out = []
  for (let n = parts.length - 1; n >= MIN_FOLDER_PARTS; n--) out.push('/' + parts.slice(0, n).join('/'))
  return out // nearest folder first
}

// The screen a place belongs to: 'cosmetics:Glyph' -> 'cosmetics', 'foundry_misc_catalog' -> 'foundry'.
const screenOf = (place) => place.startsWith('foundry_') ? 'foundry' : place.split(':')[0]
const byScreen = (counts) => {
  const out = {}
  for (const [place, n] of Object.entries(counts)) out[screenOf(place)] = (out[screenOf(place)] || 0) + n
  return out
}
const clearPlace = (counts, total) => {
  const [place, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  return n / total >= MIN_PURITY ? place : undefined
}

export function learnTable(placements) {
  const exact = {}
  const tally = {}
  for (const [key, place] of placements) {
    exact[norm(key)] = place
    for (const folder of folders(key)) {
      tally[folder] ??= {}
      tally[folder][place] = (tally[folder][place] || 0) + 1
    }
  }
  const table = { exact, folders: {} }
  for (const [folder, counts] of Object.entries(tally)) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    table.folders[folder] = clearPlace(counts, total) ?? clearPlace(byScreen(counts), total) ?? null // null = mixed
  }
  return table
}

const MIN_LABEL_ITEMS = 3

// Learns a place for each official parent and official list from the items
// the app already places. A place counts only with 3+ items and 90% agreement;
// otherwise null (mixed). records: [{ uniqueName, parent, list }].
export function learnLabels(records, table) {
  const tally = { parents: {}, lists: {} }
  for (const r of records) {
    const place = table.exact[norm(r.uniqueName)]
    if (!place) continue
    if (r.parent) { const k = norm(r.parent); (tally.parents[k] ??= {})[place] = (tally.parents[k][place] || 0) + 1 }
    if (r.list) (tally.lists[r.list] ??= {})[place] = (tally.lists[r.list][place] || 0) + 1
  }
  const decide = (counts) => {
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    if (total < MIN_LABEL_ITEMS) return undefined
    return clearPlace(counts, total) ?? clearPlace(byScreen(counts), total) ?? null
  }
  const out = { parents: {}, lists: {} }
  for (const kind of ['parents', 'lists']) {
    for (const [k, counts] of Object.entries(tally[kind])) {
      const place = decide(counts)
      if (place !== undefined) out[kind][k] = place
    }
  }
  return out
}

// Owner decisions for a whole kind: { match: '/folder/', place, why }.
// In match, * stands for exactly one folder name.
export function matchKindRule(rules = [], key) {
  const k = norm(key)
  for (const rule of rules) {
    const pattern = new RegExp('^' + norm(rule.match).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+'))
    if (pattern.test(k)) return rule
  }
  return null
}

// Order: what the app shows today, then the owner's kind decisions, then the
// nearest clear folder, then the official parent, then the official list.
export function placeEntry(table, key, { labels, record, kindRules } = {}) {
  const k = norm(key)
  if (k in table.exact) return { place: table.exact[k], rule: 'exact' }
  const kind = matchKindRule(kindRules, key)
  if (kind) return { place: kind.place, rule: 'kind-rule' }
  for (const folder of folders(key)) {
    if (!(folder in table.folders)) continue
    if (table.folders[folder]) return { place: table.folders[folder], rule: 'folder' }
    break // nearest known folder is mixed: do not climb past it
  }
  const byParent = record?.parent && labels?.parents[norm(record.parent)]
  if (byParent) return { place: byParent, rule: 'parent' }
  const byList = record?.list && labels?.lists[record.list]
  if (byList) return { place: byList, rule: 'list' }
  return { place: 'unsorted', rule: 'unsorted' }
}

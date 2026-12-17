// Routes the saved wiki and the game's own data list for an item but the app did not show (TASK-166).
// Keyed by the game's item path so look-alike items never inherit a route. Added after the normal lookup.
import g1 from './g1.js'
import g2 from './g2.js'
import g3 from './g3.js'
import g4 from './g4.js'
import g5 from './g5.js'
import g6 from './g6.js'

export const MISSING_ROUTES = new Map()
for (const entry of [...g1, ...g2, ...g3, ...g4, ...g5, ...g6]) {
  const list = MISSING_ROUTES.get(entry.path) || []
  list.push({ type: 'non-drop', text: entry.text, source: entry.source || 'Warframe Wiki' })
  MISSING_ROUTES.set(entry.path, list)
}

const squash = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

// Adds each saved route unless a row with the same words is already shown.
export function addMissingRoutes(path, sources) {
  const extra = MISSING_ROUTES.get(path)
  if (!extra) return sources
  const seen = sources.map((source) => squash(source.text))
  const added = extra.filter((row) => !seen.some((text) => text && text.includes(squash(row.text))))
  return added.length ? [...sources, ...added] : sources
}

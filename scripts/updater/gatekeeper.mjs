// Updater design v2, stage 7, part 4: the gatekeeper. Compares a newly built item list
// with the last good one. A bad build is thrown away (the caller keeps the old one).
import { createHash } from 'node:crypto'
import { norm } from './sorting-table.mjs'

// The game makers do remove a few items now and then; losing more than this means a broken download.
const MAX_GONE = (previousCount) => Math.max(20, Math.floor(previousCount * 0.02))

export function bundleFingerprint(bundle) {
  const rows = bundle.entries.map((e) => `${e.uniqueName}\t${e.name || ''}\t${e.place}`).sort()
  return createHash('sha256').update(rows.join('\n')).digest('hex')
}

export function gate({ previousIds, next, unreadFiles = [], hiddenKeys }) {
  const reasons = []
  const entries = next?.entries || []
  if (!entries.length) reasons.push('The new build has no entries at all.')
  if (unreadFiles.length) reasons.push(`Official files that could not be read: ${unreadFiles.join(', ')}.`)
  const noPlace = entries.filter((e) => !e.place)
  if (noPlace.length) reasons.push(`${noPlace.length} entries have no place (first: ${noPlace[0].uniqueName}).`)
  const shown = entries.filter((e) => e.place !== 'hidden' && hiddenKeys?.has(norm(e.uniqueName)))
  if (shown.length) reasons.push(`${shown.length} hidden-on-purpose items would be shown (first: ${shown[0].uniqueName}).`)
  if (previousIds?.length && entries.length) {
    const now = new Set(entries.map((e) => e.uniqueName))
    const gone = previousIds.filter((id) => !now.has(id))
    if (gone.length > MAX_GONE(previousIds.length)) reasons.push(`${gone.length} entries disappeared since the last good build (more than ${MAX_GONE(previousIds.length)} is treated as a broken download).`)
  }
  return { ok: reasons.length === 0, reasons, fingerprint: entries.length ? bundleFingerprint(next) : null }
}

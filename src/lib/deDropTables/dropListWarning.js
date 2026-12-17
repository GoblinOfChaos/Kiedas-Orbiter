// Warning for the in-app banner about the saved official drop list (owner's order 2026-12-16:
// keep the last good copy, but say so the same day). The list refreshes daily, so more than
// 2 days old means the refresh is failing. Unread parts are named so they get fixed.
const STALE_MS = 2 * 24 * 60 * 60 * 1000

export function dropListWarning(snapshot, now = Date.now()) {
  const unread = (snapshot?.unreadSections || []).map((s) => s.section || String(s))
  if (unread.length) return { kind: 'unread', sections: unread }
  const fetched = Date.parse(snapshot?.fetchedAt || '')
  if (Number.isFinite(fetched) && now - fetched > STALE_MS) {
    return { kind: 'stale', since: new Date(fetched).toISOString().slice(0, 10) }
  }
  return null
}

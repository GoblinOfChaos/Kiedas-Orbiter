// Age alarm for every downloaded source (updater design v2, rule 2). Each source refreshes at
// least daily, so more than 2 days since its last good download means its refresh is failing.
// Ages come from the data_source_ages command (seconds; null = never downloaded). The official
// drop page has its own warning (deDropTables/dropListWarning.js) because it also names unread parts.
export const SOURCE_IDS = ['official-data', 'export-plus', 'fan-drops', 'fan-items', 'varzia', 'browse-wf']
const STALE_SECS = 2 * 24 * 60 * 60

export function sourceAgeWarnings(ages, now = Date.now()) {
  return SOURCE_IDS.flatMap((source) => {
    const age = ages?.[source]
    if (typeof age !== 'number' || age <= STALE_SECS) return []
    return [{ source, since: new Date(now - age * 1000).toISOString().slice(0, 10) }]
  })
}

// Pure helpers to build the "New and missing from app" list for the daily
// wiki-update status note. Input rows come from scripts/check-completeness.mjs
// --full: one row per catalog item, compact shape
// { name, uniqueName, category, status, failedChecks, screens, blockingCannot }.

const RULE_MEANINGS = {
  U1_catalog: 'no card',
  U2_name: 'no name',
  U3_image: 'no picture',
  U5_acquisition: 'no usable way-to-get',
  U6_description: 'no description',
  recipe: 'recipe missing',
}

function ruleMeaning(rule) {
  return RULE_MEANINGS[rule] || rule
}

function gapKey(row) {
  return `${row.category || 'unknown'}|${row.uniqueName || row.name}`
}

function missingText(row) {
  const checks = Array.isArray(row.failedChecks) ? row.failedChecks : []
  if (checks.length === 0) return 'gap (no detail recorded)'
  return checks.map(ruleMeaning).join(', ')
}

export function buildGapList({ rows = [], previousKeys = [], hiddenNames = [], canaries = [] } = {}) {
  const hidden = new Set(hiddenNames)
  const gaps = []
  let hiddenCount = 0

  for (const row of rows) {
    if (!row || row.status === 'PASS') continue
    if (hidden.has(row.name)) {
      hiddenCount += 1
      continue
    }
    gaps.push(row)
  }

  const byCategory = {}
  const byRule = {}
  const keys = []
  for (const gap of gaps) {
    const cat = gap.category || 'unknown'
    byCategory[cat] = (byCategory[cat] || 0) + 1
    const checks = Array.isArray(gap.failedChecks) ? gap.failedChecks : []
    for (const rule of checks) {
      byRule[rule] = (byRule[rule] || 0) + 1
    }
    keys.push(gapKey(gap))
  }

  const previous = new Set(previousKeys)
  const firstRun = previousKeys.length === 0
  const newSinceLast = firstRun ? null : gaps.filter(g => !previous.has(gapKey(g)))

  const canaryLines = []
  for (const canary of canaries) {
    const row = rows.find(r => r && r.name === canary)
    if (!row) {
      canaryLines.push(`${canary}: not found in the check`)
      continue
    }
    const checks = Array.isArray(row.failedChecks) ? row.failedChecks : []
    const card = !checks.includes('U1_catalog') ? 'yes' : 'no'
    const wayToGet = !checks.includes('U5_acquisition') ? 'yes' : 'no'
    canaryLines.push(`${canary}: card ${card}, way-to-get ${wayToGet}`)
  }

  const lines = []
  lines.push(`Items with a gap: ${gaps.length} (hidden on purpose: ${hiddenCount})`)
  for (const [cat, count] of Object.entries(byCategory)) {
    lines.push(`${cat}: ${count}`)
  }
  for (const [rule, count] of Object.entries(byRule)) {
    lines.push(`${ruleMeaning(rule)}: ${count}`)
  }
  lines.push(firstRun
    ? 'First run, no earlier list to compare'
    : `New since last run: ${newSinceLast.length}`)
  for (const line of canaryLines) {
    lines.push(line)
  }
  const shown = (firstRun ? gaps : newSinceLast).slice(0, 30)
  for (const gap of shown) {
    lines.push(`${gap.name} [${gap.category || 'unknown'}]: ${missingText(gap)}`)
  }

  return {
    total: gaps.length,
    byCategory,
    byRule,
    newSinceLast,
    hiddenCount,
    canaryLines,
    lines,
    keys,
  }
}

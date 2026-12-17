// Splits every route-conflict pair into numbered batches for verification (TASK-166).
// usage: node scripts/wiki-audit/make-verify-chunks.mjs [out-dir] [batches]
import fs from 'node:fs'
import path from 'node:path'
const dir = path.resolve(process.argv[2] || 'scripts/wiki-audit/out-166')
const N = Number(process.argv[3] || 6)
const rc = JSON.parse(fs.readFileSync(dir + '/route-conflicts.json', 'utf8'))
const app = JSON.parse(fs.readFileSync(dir + '/app-routes.json', 'utf8'))
const rows = rc.routeConflictPairs.map((p) => {
  const a = app[p.uniqueName] || {}
  const today = (a.sources || []).map((s) => s.type + ': ' + s.text + (s.source ? ' [' + s.source + ']' : ''))
  return {
    id: p.id, item: p.name, category: p.category, checkerClass: p.proposedClass,
    noiseRuleHid: !!p.noise,
    wikiFact: (p.wiki && (p.wiki.text || p.wiki.auditText)) || '',
    appRow: (p.app && p.app.text) || '',
    deEvidence: JSON.stringify(p.deEvidence || p.deSupportEvidence || '').slice(0, 1500),
    conflict: p.conflict, appToday: today,
  }
})
const size = Math.ceil(rows.length / N)
for (let i = 0; i < N; i++) {
  const part = rows.slice(i * size, (i + 1) * size)
  fs.writeFileSync(dir + '/verify-chunk-' + (i + 1) + '.json', JSON.stringify(part, null, 1))
  console.log(i + 1, part.length, part[0].id)
}
console.log('total', rows.length)

// Round B of TASK-166: batches for every item the audit marked partial, missing, or with a text that lost its number.
// usage: node scripts/wiki-audit/make-verify-chunks-b.mjs [out-dir] [per-batch]
import fs from 'node:fs'
import path from 'node:path'
const dir = path.resolve(process.argv[2] || 'scripts/wiki-audit/out-166')
const per = Number(process.argv[3] || 100)
const report = JSON.parse(fs.readFileSync(dir + '/audit-report.json', 'utf8'))
const missingNumber = new Set(((report.defects && report.defects.app_text_missing_number) || []).map((d) => d.uniqueName || d.name))
const picked = report.items.filter((i) => i.status === 'app_partial' || i.status === 'app_missing' || missingNumber.has(i.uniqueName) || missingNumber.has(i.name))
const lines = (i) => {
  const src = (i.appSources && i.appSources.sources) || []
  const seen = new Set()
  const out = []
  for (const s of src) {
    const t = s.type + ': ' + s.text + (s.source ? ' [' + s.source + ']' : '')
    const key = t.slice(0, 120)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(t.slice(0, 220))
    if (out.length >= 25) break
  }
  return out
}
const rows = picked.map((i, n) => ({
  id: 'B' + String(n + 1).padStart(4, '0'),
  item: i.name, category: i.category, status: i.status,
  textLostNumber: missingNumber.has(i.uniqueName) || missingNumber.has(i.name),
  wikiFacts: (i.wikiFacts || []).slice(0, 8).map((f) => ({ kind: f.kind, where: f.where, detail: String(f.detail || f.evidence || '').slice(0, 400) })),
  appToday: lines(i), appSourceCount: (i.appSources && i.appSources.count) || 0,
}))
const N = Math.ceil(rows.length / per)
for (let k = 0; k < N; k++) {
  const part = rows.slice(k * per, (k + 1) * per)
  fs.writeFileSync(dir + '/verifyB-chunk-' + (k + 1) + '.json', JSON.stringify(part, null, 1))
  console.log(k + 1, part.length, part[0].id)
}
console.log('total', rows.length, 'batches', N)

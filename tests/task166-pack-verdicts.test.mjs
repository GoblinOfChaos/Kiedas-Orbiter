// Self-check for a helper's verdicts.json on one evidence batch (TASK-166 goal 3).
// Finds the batch by the first id (N0001 style) in out-166/verifyN-chunk-*.json.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = path.resolve(process.env.CHUNK_DIR || 'scripts/wiki-audit/out-166')
const verdictFile = path.resolve(process.env.VERDICTS || 'verdicts.json')
const OK = new Set(['backed', 'not_backed', 'contradicted', 'cannot_tell'])
const chunkFiles = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('verifyN-chunk-') && f.endsWith('.json')).map((f) => path.join(dir, f)) : []
if (!fs.existsSync(verdictFile) || !chunkFiles.length) {
  console.log('skipped: needs a verdicts.json file and out-166/verifyN-chunk-* batch files')
  process.exit(0)
}
const verdicts = JSON.parse(fs.readFileSync(verdictFile, 'utf8'))
const chunk = chunkFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).find((c) => c.some((r) => r.id === verdicts[0]?.id))
assert.ok(chunk, 'first id not found in any batch file')
const have = new Map(verdicts.map((v) => [v.id, v]))
const missing = chunk.filter((r) => !have.has(r.id)).map((r) => r.id)
console.log('batch size', chunk.length, 'verdicts', verdicts.length, 'missing ids:', missing.length, missing.slice(0, 10).join(' '))
assert.equal(missing.length, 0)
const bad = verdicts.filter((v) => !OK.has(v.verdict) || !String(v.reason || '').trim()).map((v) => v.id)
console.log('bad verdict/reason rows:', bad.length, bad.slice(0, 10).join(' '))
assert.equal(bad.length, 0)
const count = {}
for (const v of verdicts) count[v.verdict] = (count[v.verdict] || 0) + 1
console.log('counts', JSON.stringify(count))

// Self-check for a helper's verdicts.json (TASK-149 restart, continued in TASK-166).
// Finds which chunk it answers by its first id.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = path.resolve(process.env.CHUNK_DIR || 'scripts/wiki-audit/out-166')
const verdictFile = path.resolve(process.env.VERDICTS || 'verdicts.json')
const OK = new Set(['app_wrong', 'app_incomplete', 'wiki_old_app_right', 'same_place_different_words', 'checker_error', 'cannot_tell'])
// Local-only inputs (the results folders are never saved to history): a helper's verdicts file and the four chunk files.
let prefix = process.env.CHUNK_PREFIX || 'verify-chunk-'
try { if (!process.env.CHUNK_PREFIX && /^B\d/.test(JSON.parse(fs.readFileSync(verdictFile, 'utf8'))[0]?.id)) prefix = 'verifyB-chunk-' } catch {}
const chunkFiles = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.json')).map((f) => path.join(dir, f)) : []
if (!fs.existsSync(verdictFile) || !chunkFiles.length) {
  console.log('skipped: needs local results folders (a verdicts.json file and out-166/verify-chunk-* batch files)')
  process.exit(0)
}
const verdicts = JSON.parse(fs.readFileSync(verdictFile, 'utf8'))
const chunks = chunkFiles.map((file) => JSON.parse(fs.readFileSync(file, 'utf8')))
const chunk = chunks.find((c) => c.some((r) => r.id === verdicts[0]?.id))
assert.ok(chunk, 'first id not found in any chunk')
console.log('chunk size', chunk.length, 'verdicts', verdicts.length)
const have = new Map(verdicts.map((v) => [v.id, v]))
const missing = chunk.filter((r) => !have.has(r.id)).map((r) => r.id)
console.log('missing ids:', missing.length, missing.slice(0, 10).join(' '))
assert.equal(missing.length, 0)
const bad = verdicts.filter((v) => !OK.has(v.verdict) || !String(v.reason || '').trim()).map((v) => v.id)
console.log('bad verdict/reason rows:', bad.length, bad.slice(0, 10).join(' '))
assert.equal(bad.length, 0)
const count = {}
for (const v of verdicts) count[v.verdict] = (count[v.verdict] || 0) + 1
console.log('counts', JSON.stringify(count))

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const auditRoot = path.resolve(process.env.P36_AUDIT_REPO || path.join(import.meta.dirname, '../..'))
const data = JSON.parse(fs.readFileSync(path.join(auditRoot, 'src-tauri/data/assets/data/placeholder-exceptions.json'), 'utf8'))

test('placeholder-exceptions entries are complete and unique', () => {
  const bad = []
  const seen = new Set()
  for (const item of data.items ?? []) {
    if (typeof item.uniqueName !== 'string' || !item.uniqueName.startsWith('/Lotus/')) bad.push({ item, problem: 'uniqueName must be a string starting with /Lotus/' })
    if (typeof item.name !== 'string' || !item.name.trim()) bad.push({ item, problem: 'name must be a non-empty string' })
    if (typeof item.reason !== 'string' || !item.reason.trim()) bad.push({ item, problem: 'reason must be a non-empty string' })
    if (seen.has(item.uniqueName)) bad.push({ item, problem: 'duplicate uniqueName' })
    seen.add(item.uniqueName)
  }
  assert.equal(bad.length, 0, 'first 5: ' + JSON.stringify(bad.slice(0, 5)))
})

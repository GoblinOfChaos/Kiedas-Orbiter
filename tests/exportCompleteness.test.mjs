import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function findProblems(app, official) {
  const problems = []
  for (const record of official.ExportUpgrades) {
    const saved = app[record.uniqueName]
    if (!saved) {
      problems.push(`${record.uniqueName}: missing`)
      continue
    }
    for (const [field, value] of Object.entries(record)) {
      if (Array.isArray(value) && (!Array.isArray(saved[field]) || saved[field].length < value.length)) {
        problems.push(`${record.uniqueName}: ${field} has ${Array.isArray(saved[field]) ? saved[field].length : 'no list'}; official has ${value.length}`)
      }
    }
  }
  return problems
}

test('finds short lists and accepts complete lists', () => {
  const official = { ExportUpgrades: [{ uniqueName: '/example', stats: [1, 2, 3] }] }
  assert.equal(findProblems({ '/example': { stats: [1, 2] } }, official).length, 1)
  assert.equal(findProblems({ '/example': { stats: [1, 2, 3] } }, official).length, 0)
  assert.equal(findProblems({}, official).length, 1)
})

test('saved upgrades contain official items and complete lists', () => {
  const dataDir = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data'
  const app = JSON.parse(readFileSync(join(dataDir, 'export/ExportUpgrades.json'), 'utf8'))
  const official = JSON.parse(readFileSync(join(dataDir, 'export/de/ExportUpgrades_en.json'), 'utf8'))
  const problems = findProblems(app, official)
  assert.equal(problems.length, 0, `first 5: ${JSON.stringify(problems.slice(0, 5))}`)
})

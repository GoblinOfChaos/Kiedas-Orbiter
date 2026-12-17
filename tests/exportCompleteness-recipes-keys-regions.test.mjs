import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function findProblems(app, official, category) {
  const problems = []
  for (const record of official[category]) {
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

test('finds missing items and short lists', () => {
  const official = { ExportRecipes: [{ uniqueName: '/example', ingredients: [1, 2] }] }
  assert.equal(findProblems({}, official, 'ExportRecipes').length, 1)
  assert.equal(findProblems({ '/example': { ingredients: [1] } }, official, 'ExportRecipes').length, 1)
  assert.equal(findProblems({ '/example': { ingredients: [1, 2] } }, official, 'ExportRecipes').length, 0)
})

for (const category of ['ExportRecipes', 'ExportResources', 'ExportKeys', 'ExportRegions']) {
  test(`saved ${category} contains official items and complete lists`, () => {
    const dataDir = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data'
    const app = JSON.parse(readFileSync(join(dataDir, 'export', `${category}.json`), 'utf8'))
    const official = JSON.parse(readFileSync(join(dataDir, 'export', 'de', `${category}_en.json`), 'utf8'))
    const problems = findProblems(app, official, category)
    assert.equal(problems.length, 0, `first 5: ${JSON.stringify(problems.slice(0, 5))}`)
  })
}

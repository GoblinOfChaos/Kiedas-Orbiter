import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function findProblems(app, official, category) {
  const problems = []
  for (const record of official[category]) {
    const saved = app[record.uniqueName]
    if (!saved) { problems.push(`${record.uniqueName}: missing`); continue }
    for (const [field, value] of Object.entries(record)) {
      if (Array.isArray(value) && (!Array.isArray(saved[field]) || saved[field].length < value.length)) {
        problems.push(`${record.uniqueName}: ${field} is shorter than the official list`)
      }
    }
  }
  return problems
}

test('finds missing items and short lists', () => {
  const official = { Example: [{ uniqueName: '/example', items: [1, 2] }] }
  assert.equal(findProblems({}, official, 'Example').length, 1)
  assert.equal(findProblems({ '/example': { items: [1] } }, official, 'Example').length, 1)
  assert.equal(findProblems({ '/example': { items: [1, 2] } }, official, 'Example').length, 0)
})

test('saved copies contain official items and complete lists', () => {
  const dataDir = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data'
  for (const name of ['Customs', 'Flavour', 'Sentinels', 'Gear']) {
    const category = `Export${name}`
    const app = JSON.parse(readFileSync(join(dataDir, 'export', `${category}.json`), 'utf8'))
    const official = JSON.parse(readFileSync(join(dataDir, 'export', 'de', `${category}_en.json`), 'utf8'))
    const problems = findProblems(app, official, category)
    assert.equal(problems.length, 0, `${category} first 5: ${JSON.stringify(problems.slice(0, 5))}`)
  }
})

test('all official fields are considered during merging', () => {
  for (const name of ['de_customs.rs', 'de_sentgear.rs']) {
    const source = readFileSync(join('src-tauri/src', name), 'utf8')
    assert.match(source, /for \(field, value\) in de_record/)
  }
})

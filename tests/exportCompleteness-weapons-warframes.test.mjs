import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function findProblems(app, records) {
  const problems = []
  for (const record of records) {
    const saved = app[record.uniqueName]
    if (!saved) { problems.push(`${record.uniqueName}: missing`); continue }
    for (const [field, value] of Object.entries(record)) {
      if (Array.isArray(value) && (!Array.isArray(saved[field]) || saved[field].length < value.length)) {
        problems.push(`${record.uniqueName}: ${field} has ${Array.isArray(saved[field]) ? saved[field].length : 'no list'}; official has ${value.length}`)
      }
    }
  }
  return problems
}

test('detects missing items and short lists', () => {
  const official = [{ uniqueName: '/example', list: [1, 2] }]
  assert.equal(findProblems({}, official).length, 1)
  assert.equal(findProblems({ '/example': { list: [1] } }, official).length, 1)
  assert.equal(findProblems({ '/example': { list: [1, 2] } }, official).length, 0)
})

for (const [name, keys] of [['Weapons', ['ExportWeapons', 'ExportRailjackWeapons']], ['Warframes', ['ExportWarframes']]]) {
  test(`saved ${name} contain official items and complete lists`, () => {
    const dir = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data'
    const app = JSON.parse(readFileSync(join(dir, `export/Export${name}.json`), 'utf8'))
    const official = JSON.parse(readFileSync(join(dir, 'export', 'de', `Export${name}_en.json`), 'utf8'))
    const problems = findProblems(app, keys.flatMap(key => official[key] || []))
    assert.equal(problems.length, 0, `first 5: ${JSON.stringify(problems.slice(0, 5))}`)
  })
}

test('refresh accepts official fields beyond a fixed list', () => {
  for (const name of ['weapons', 'warframes']) {
    const source = readFileSync(`src-tauri/src/de_${name}.rs`, 'utf8')
    assert.doesNotMatch(source, /const (?:MERGE_FIELDS|ADAPTER_FIELDS)/, `${name} still limits official fields`)
  }
})

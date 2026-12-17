import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const minimums = { ExportDrones: 6, ExportFusionBundles: 51, ExportSortieRewards: 5 }

function problemsFor(read) {
  const problems = []
  for (const [name, minimum] of Object.entries(minimums)) {
    try {
      const data = JSON.parse(read(`${name}_en.json`))
      const count = name === 'ExportSortieRewards'
        ? (data && !Array.isArray(data) && typeof data === 'object' ? Object.keys(data).length : 0)
        : (Array.isArray(data?.[name]) ? data[name].length : 0)
      if (count < minimum) problems.push(`${name}: ${count}, need at least ${minimum}`)
    } catch (error) {
      problems.push(`${name}: ${error.code === 'ENOENT' ? 'missing' : 'unreadable or invalid JSON'}`)
    }
  }
  return problems
}

test('checks missing and incomplete files using small fake examples', () => {
  const fake = {
    'ExportDrones_en.json': JSON.stringify({ ExportDrones: Array(6).fill({}) }),
    'ExportFusionBundles_en.json': JSON.stringify({ ExportFusionBundles: Array(50).fill({}) }),
    'ExportSortieRewards_en.json': JSON.stringify({ a: [], b: [], c: [], d: [], e: [] }),
  }
  const problems = problemsFor(file => fake[file])
  assert.equal(problems.length, 1, `first 5: ${JSON.stringify(problems.slice(0, 5))}`)
  assert.match(problems[0], /ExportFusionBundles/)
  delete fake['ExportDrones_en.json']
  assert.equal(problemsFor(file => { if (!(file in fake)) { const e = new Error('missing'); e.code = 'ENOENT'; throw e } return fake[file] }).length, 2)
})

test('the saved English files contain at least the official minimums', () => {
  const directory = join(process.env.PREVIEW_DATA_DIR || 'src-tauri/data', 'export', 'de')
  const problems = problemsFor(file => readFileSync(join(directory, file), 'utf8'))
  assert.equal(problems.length, 0, `first 5: ${JSON.stringify(problems.slice(0, 5))}`)
})

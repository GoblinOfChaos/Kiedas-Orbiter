// Every "is dropped as wreckage by ..." sentence in the saved acquisition texts must match the game's own
// drop table (DropsAll blueprintLocations): same enemy, and chance = table chance x enemy blueprint drop chance.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const dataDir = process.env.PREVIEW_DATA_DIR || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data')
const dropsFile = path.join(dataDir, 'export', 'DropsAll.json')
const files = [
  'src/lib/acquisitionData.js',
  'src-tauri/data/assets/data/acquisition_overrides.json',
  'src-tauri/data/assets/data/wiki-master-acquisitions.json',
  'src-tauri/data/assets/data/acquisition_override_templates.json',
]
const ROMAN = { I: 'I', II: 'Ii', III: 'Iii', IV: 'Iv', V: 'V' }

test('wreckage drop sentences match the game drop table', { skip: !fs.existsSync(dropsFile) && 'needs the saved game data' }, () => {
  const drops = JSON.parse(fs.readFileSync(dropsFile, 'utf8'))
  const table = new Map()
  for (const b of drops.blueprintLocations) {
    const per = new Map()
    for (const e of b.enemies || []) {
      const name = e.enemyName.replace(/\s*\(Level[^)]*\)/, '').trim().toLowerCase()
      const pct = (Number(e.chance) * Number(e.enemyBlueprintDropChance ?? e.enemyItemDropChance ?? 100)) / 100
      if (!per.has(name)) per.set(name, [])
      per.get(name).push(pct)
    }
    table.set(b.itemName.toLowerCase(), per)
  }
  const sentence = /The ([A-Z][a-z]+ [A-Za-z]+) Mk (IV|V|I{1,3}) is dropped as wreckage by (.+?)\.(?=\s|\\n|"|$)/g
  const wrong = new Set()
  let checked = 0
  for (const rel of files) {
    const text = fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\\n/g, ' ')
    for (const m of text.matchAll(sentence)) {
      const per = table.get(`${m[1]} Mk ${ROMAN[m[2]]}`.toLowerCase())
      if (!per) continue
      for (const p of m[3].matchAll(/((?:Elite )?[A-Z][A-Za-z-]+(?: [A-Z][A-Za-z-]+)*?)s? \(([\d.]+)%\)/g)) {
        const name = p[1].replace(/^(?:and|or) /i, '').toLowerCase().replace(/(crewship|weaver|outrider)s$/, '$1')
        const pct = Number(p[2])
        checked++
        const have = per.get(name)
        if (!have || !have.some((c) => Math.abs(c - pct) < 0.06)) wrong.add(`${m[1]} Mk ${m[2]}: ${p[1]} (${p[2]}%)`)
      }
    }
  }
  assert.ok(checked > 80, `only ${checked} wreckage claims were found`)
  assert.deepEqual([...wrong].sort(), [], `${wrong.size} wreckage claims differ from the game table`)
})

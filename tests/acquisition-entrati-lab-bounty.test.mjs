// TASK-166: the game files every Entrati Lab bounty reward under rotation C (final stage). The saved wiki resource
// sources must say C, not the wiki's A, and every such item must really be in the game's Entrati Lab table.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const dataDir = process.env.PREVIEW_DATA_DIR || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data')
const game = JSON.parse(fs.readFileSync(path.join(dataDir, 'export', 'DropsAll.json'), 'utf8'))
const src = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/wiki-resource-sources.json', 'utf8'))

test('Entrati Lab bounty rows use the game rotation', () => {
  const rot = new Map() // lowercase item -> set of rotations in the game table
  for (const b of game.entratiLabRewards) for (const [r, items] of Object.entries(b.rewards)) for (const it of items) {
    const k = it.itemName.toLowerCase(); if (!rot.has(k)) rot.set(k, new Set()); rot.get(k).add(r)
  }
  let checked = 0
  const bad = []
  for (const [name, entry] of Object.entries(src)) {
    for (const d of (Array.isArray(entry) ? entry : entry.drops || [])) {
      if (d.missionType !== 'Sanctum Anatomica Bounty') continue
      checked++
      const have = new Set([...rot].filter(([k]) => k === name || k.endsWith(' ' + name) || k.includes(name)).flatMap(([, v]) => [...v]))
      if (!have.has(d.rotationOrTable)) bad.push(name + ' ' + d.source + ' ' + d.rotationOrTable + ' game:' + [...have])
    }
  }
  assert.ok(checked >= 19, 'only ' + checked + ' rows checked')
  assert.deepEqual(bad.slice(0, 20), [], bad.length + ' rows differ from the game')
})

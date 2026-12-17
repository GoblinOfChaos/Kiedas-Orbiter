// TASK-166: a wiki "Acquisition" section that holds only an interactive map must not become acquisition text
// (its saved rendering was the whole Duviri map's pop-up notes: player tips, owl puzzles, Zariman Tablet quiz questions).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const pagesFile = path.resolve(process.cwd(), '../../wiki_store/pages.jsonl')
const src = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/wiki-resource-sources.json', 'utf8'))

test('no resource keeps map pop-up notes as acquisition text', { skip: !fs.existsSync(pagesFile) && 'needs the saved wiki' }, () => {
  const pages = new Map()
  for (const l of fs.readFileSync(pagesFile, 'utf8').split('\n')) { if (!l) continue; const p = JSON.parse(l); pages.set(p.title.toLowerCase(), p.wikitext || '') }
  const bad = []
  let mapPages = 0
  for (const e of Object.values(src)) {
    const wt = pages.get(String(e.name).toLowerCase()) || ''
    const mapHeads = new Set()
    for (const m of wt.matchAll(/^==\s*([^=\n]+?)\s*==\s*\n([\s\S]*?)(?=^==|$(?![\s\S]))/gm)) if (/\{\{\s*Map\s*\|/i.test(m[2])) mapHeads.add(m[1].trim().toLowerCase())
    if (mapHeads.size) mapPages++
    for (const s of e.otherSections || []) if (mapHeads.has(String(s.heading).trim().toLowerCase())) bad.push(e.name + ': ' + s.heading)
  }
  assert.ok(mapPages >= 11, 'only ' + mapPages + ' pages with a map section were seen')
  assert.deepEqual(bad, [], bad.length + ' map-only sections still kept')
})

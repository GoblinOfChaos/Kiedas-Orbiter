import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildDailyRecord } from '../scripts/daily-record.mjs'

const day = '2026-12-09'
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-record-'))
  const home = path.join(root, 'wiki_xml_export/update-home')
  fs.mkdirSync(path.join(home, 'de-watch/reports'), { recursive: true })
  fs.mkdirSync(path.join(home, 'logs'), { recursive: true })
  return { root, home }
}
function put(home, name, text) { fs.writeFileSync(path.join(home, name), text) }
test('quiet day and repeat writing', () => {
  const { root, home } = setup()
  put(home, `de-watch/reports/de-${day}-010500.txt`, 'Checked 2026-12-09 01:05 UTC\nNothing changed in the game data.')
  buildDailyRecord({ root, day })
  const file = path.join(home, `daily/record-${day}.txt`)
  const first = fs.readFileSync(file, 'utf8')
  assert.match(first, /Nothing changed today\./)
  assert.match(first, /New game items: none/)
  buildDailyRecord({ root, day })
  assert.equal(fs.readFileSync(file, 'utf8'), first)
})
test('refused changes are not live and the failed check is named safely', () => {
  const { root, home } = setup()
  put(home, `de-watch/reports/de-${day}-010500.txt`, "1 new item, 0 missing items, 0 shrunken lists\nNew item: Example (in Customs), hidden in the game's codex\n")
  put(home, `logs/update-${day}-0105.log`, '27 pages changed, 12 added, 0 lost.\nPages changed (up to 200 listed): Alpha\nCheck tests/data/verifiedRoutes.resources.test.mjs FAILED after the update.\nThe check "tests/data/verifiedRoutes.resources.test.mjs" failed after the update, so the previous saved wiki was put back and the live copy is identical to before.\n')
  buildDailyRecord({ root, day })
  const text = fs.readFileSync(path.join(home, `daily/record-${day}.txt`), 'utf8')
  assert.match(text, /Example.*hidden in the game's codex/)
  assert.match(text, /update.*refused/i)
  assert.match(text, /verifiedRoutes\.resources\.test/)
  assert.match(text, /Wiki pages changed \/ added \/ lost: none/)
  assert.doesNotMatch(text, /27 pages changed|Alpha|tests\/data|\.mjs/)
})
test('applied changes include pages, counts and reread items', () => {
  const { root, home } = setup()
  put(home, `logs/update-${day}-0105.log`, '2 pages changed, 1 added, 0 lost.\nPages changed (up to 200 listed): Alpha, Beta\nPages added (up to 200 listed): Gamma\nAll checks and audit passed, so the new saved wiki is now live.\n')
  put(home, 'reread-list.json', JSON.stringify({ items: [{ title: 'Shedu', firstSeen: day }] }))
  buildDailyRecord({ root, day })
  const text = fs.readFileSync(path.join(home, `daily/record-${day}.txt`), 'utf8')
  assert.match(text, /2 changed, 1 added, 0 lost/)
  assert.match(text, /Alpha.*Beta.*Gamma/)
  assert.match(text, /Shedu/)
})

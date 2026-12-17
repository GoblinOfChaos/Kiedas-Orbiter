import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { updateDisagreementList, defaultItemRouteCommands } from '../scripts/wiki-update.mjs'

function setup(pairs) {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'disagree-app-'))
  const updateHome = fs.mkdtempSync(path.join(os.tmpdir(), 'disagree-home-'))
  fs.mkdirSync(path.join(appDir, 'scripts/wiki-audit/out'), { recursive: true })
  fs.writeFileSync(path.join(appDir, 'scripts/wiki-audit/out/route-conflicts.json'), JSON.stringify({ routeConflictPairs: pairs }))
  return { appDir, updateHome }
}
const pair = (name, conflict, noise) => ({ name, category: 'weapons', proposedClass: 'needs_game_check', conflict, noise })

test('1. the updater runs the wiki-versus-app comparison as a step', () => {
  const step = defaultItemRouteCommands('/fake/root', '/fake/app').find((c) => c.name === 'list wiki versus app disagreements')
  assert.ok(step)
  assert.deepEqual(step.args, ['scripts/wiki-audit/generate-route-conflicts.mjs'])
  assert.equal(step.env.WIKI_STORE_DIR, '/fake/root/wiki_store')
})

test('2. waiting list: new disagreements are counted once, noise is skipped, fixed ones drop off', async () => {
  const lines = []
  const say = (m) => lines.push(m)
  const { appDir, updateHome } = setup([pair('Enkaus Barrel', 'app says Vesper'), pair('Noisy', 'x', 'noise reason'), pair('Maim', 'app says Dropped by')])
  const first = await updateDisagreementList({ appDir, updateHome, today: '2026-12-06', say })
  assert.deepEqual(first, { newCount: 2, totalWaiting: 2 })
  const second = await updateDisagreementList({ appDir, updateHome, today: '2026-12-07', say })
  assert.deepEqual(second, { newCount: 0, totalWaiting: 2 })
  const saved = JSON.parse(fs.readFileSync(path.join(updateHome, 'disagreements-waiting.json'), 'utf8'))
  assert.equal(saved.items.find((i) => i.item === 'Maim').firstSeen, '2026-12-06')
  fs.writeFileSync(path.join(appDir, 'scripts/wiki-audit/out/route-conflicts.json'), JSON.stringify({ routeConflictPairs: [pair('Maim', 'app says Dropped by'), pair('Quartakk', 'missing market')] }))
  const third = await updateDisagreementList({ appDir, updateHome, today: '2026-12-08', say })
  assert.deepEqual(third, { newCount: 1, totalWaiting: 2 })
  assert.ok(lines.some((l) => l.includes('New disagreements: Quartakk')))
})

test('3. no comparison file: the list is left alone and the log says so', async () => {
  const lines = []
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'disagree-none-'))
  const updateHome = fs.mkdtempSync(path.join(os.tmpdir(), 'disagree-home-'))
  const r = await updateDisagreementList({ appDir, updateHome, today: '2026-12-06', say: (m) => lines.push(m) })
  assert.deepEqual(r, { newCount: 0, totalWaiting: 0 })
  assert.ok(lines[0].includes('waiting list is unchanged'))
})

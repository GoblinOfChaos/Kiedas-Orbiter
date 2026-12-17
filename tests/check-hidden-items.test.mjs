import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-hidden-items.mjs')

function makeTemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function writeHiddenItems(appDir, items) {
  const file = path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'placeholder-exceptions.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify({ _comment: 'test', items }, null, 2)}\n`)
}

function writePages(root, pages) {
  const file = path.join(root, 'wiki_store', 'pages.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, pages.map(page => `${JSON.stringify(page)}\n`).join(''))
}

function runScript({ root, appDir, withWikiRoot = true } = {}) {
  const env = { ...process.env }
  delete env.WIKI_ROOT
  delete env.APP_DIR
  if (withWikiRoot) env.WIKI_ROOT = root
  if (appDir !== undefined) env.APP_DIR = appDir
  try {
    const stdout = execFileSync('node', [SCRIPT], { env, cwd: appDir, encoding: 'utf8' })
    return { ok: true, status: 0, stdout }
  } catch (err) {
    return { ok: false, status: err.status, stdout: String(err.stdout || ''), stderr: String(err.stderr || '') }
  }
}

test('flags an item with its own Acquisition page and an item named in a SigilBox, skips running-text and Module: mentions', () => {
  const root = makeTemp('hidden-items-root-')
  const appDir = makeTemp('hidden-items-app-')
  writeHiddenItems(appDir, [
    { uniqueName: '/Lotus/Pauldrons', name: 'Eskhatos Pauldrons', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
    { uniqueName: '/Lotus/Sekhara', name: 'Eskhatos Sekhara', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
    { uniqueName: '/Lotus/Bioplasma', name: 'Bioplasma', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
    { uniqueName: '/Lotus/ExampleSigil', name: 'Example Sigil', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
  ])
  writePages(root, [
    { title: 'Eskhatos Pauldrons', wikitext: 'Some intro text.\n==Acquisition==\nSold by ...' },
    { title: 'Emblems', wikitext: 'List of sigils.\n{{SigilBox\n| name      = Eskhatos Sekhara\n| comment   = {{dc|172}}\n}}' },
    { title: 'Jade Shadows', wikitext: 'The quest rewards Bioplasma as story text mentions it.' },
    { title: 'Module:Cosmetics/data/armor', wikitext: 'return {\n{{SigilBox\n| name = Example Sigil\n}}\n}' },
  ])

  const res = runScript({ root, appDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  assert.equal(res.status, 0)
  assert.match(res.stdout, /Hidden items: 4 checked, 2 possibly released\./)
  const releasedLines = res.stdout.split('\n').filter(l => l.startsWith('Possibly released:'))
  assert.equal(releasedLines.length, 2, 'released lines: ' + JSON.stringify(releasedLines))
  assert.match(releasedLines[0], /Possibly released: Eskhatos Pauldrons \(\/Lotus\/Pauldrons\), wiki page "Eskhatos Pauldrons"/)
  assert.match(releasedLines[1], /Possibly released: Eskhatos Sekhara \(\/Lotus\/Sekhara\), wiki page "Emblems"/)
  assert.match(res.stdout, /Each of these needs the owner's decision: take it off the hide list and give it a route, or confirm it stays hidden\./)
})

test('case-insensitive Availability heading with spaces also flags; item without a page is not flagged', () => {
  const root = makeTemp('hidden-items-root-')
  const appDir = makeTemp('hidden-items-app-')
  writeHiddenItems(appDir, [
    { uniqueName: '/Lotus/A', name: 'Available Item', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
    { uniqueName: '/Lotus/B', name: 'Quiet Item', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
  ])
  writePages(root, [
    { title: 'Available Item', wikitext: 'Intro.\n== Availability ==\nGiven as a login reward.' },
  ])

  const res = runScript({ root, appDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  assert.match(res.stdout, /Hidden items: 2 checked, 1 possibly released\./)
  assert.match(res.stdout, /Possibly released: Available Item/)
})

test('zero flagged: exact summary line and no Possibly released lines', () => {
  const root = makeTemp('hidden-items-root-')
  const appDir = makeTemp('hidden-items-app-')
  writeHiddenItems(appDir, [
    { uniqueName: '/Lotus/1', name: 'Hidden One', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
    { uniqueName: '/Lotus/2', name: 'Hidden Two', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
    { uniqueName: '/Lotus/3', name: 'Hidden Three', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
  ])
  writePages(root, [
    { title: 'Hidden One', wikitext: 'Only lore mentions Hidden One here, no heading.' },
  ])

  const res = runScript({ root, appDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const lines = res.stdout.trim().split('\n')
  assert.equal(lines[0], 'Hidden items: 3 checked, 0 possibly released.')
  assert.ok(!res.stdout.includes('Possibly released'), res.stdout)
})

test('missing WIKI_ROOT exits 1 with a plain sentence; missing or invalid hide list exits 1 with a plain sentence', () => {
  const root = makeTemp('hidden-items-root-')
  const appDir = makeTemp('hidden-items-app-')
  writeHiddenItems(appDir, [{ uniqueName: '/Lotus/1', name: 'Hidden One', reason: 't', decidedBy: 'user', date: '2026-10-21' }])
  writePages(root, [{ title: 'Hidden One', wikitext: '==Acquisition==\nYes' }])

  const noRoot = runScript({ root, appDir, withWikiRoot: false })
  assert.equal(noRoot.ok, false)
  assert.equal(noRoot.status, 1)
  const noRootLines = noRoot.stdout.trim().split('\n').filter(l => l.trim())
  assert.equal(noRootLines.length, 1, noRoot.stdout)
  assert.ok(!noRootLines[0].includes('Error') && !noRootLines[0].includes('node:internal'), 'should be a plain sentence: ' + noRootLines[0])

  // Missing hide list file.
  const bareApp = makeTemp('hidden-items-app-')
  const missing = runScript({ root, appDir: bareApp })
  assert.equal(missing.ok, false)
  assert.equal(missing.status, 1)
  assert.equal(missing.stdout.trim().split('\n').filter(l => l.trim()).length, 1, missing.stdout)

  // Hide list that is not valid JSON.
  const badApp = makeTemp('hidden-items-app-')
  const badFile = path.join(badApp, 'src-tauri', 'data', 'assets', 'data', 'placeholder-exceptions.json')
  fs.mkdirSync(path.dirname(badFile), { recursive: true })
  fs.writeFileSync(badFile, '{not json')
  const bad = runScript({ root, appDir: badApp })
  assert.equal(bad.ok, false)
  assert.equal(bad.status, 1)
  assert.equal(bad.stdout.trim().split('\n').filter(l => l.trim()).length, 1, bad.stdout)
})

test('pages.jsonl lines that are not valid JSON are skipped', () => {
  const root = makeTemp('hidden-items-root-')
  const appDir = makeTemp('hidden-items-app-')
  writeHiddenItems(appDir, [
    { uniqueName: '/Lotus/1', name: 'Hidden One', reason: 'test', decidedBy: 'user', date: '2026-10-21' },
  ])
  const pagesFile = path.join(root, 'wiki_store', 'pages.jsonl')
  fs.mkdirSync(path.dirname(pagesFile), { recursive: true })
  fs.writeFileSync(pagesFile, 'this is not json\n' + JSON.stringify({ title: 'Hidden One', wikitext: 'x\n==Acquisition==\ny' }) + '\n')

  const res = runScript({ root, appDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  assert.match(res.stdout, /Possibly released: Hidden One/)
})

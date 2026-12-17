import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'build-wiki-sigils.mjs')

function makeTempSync(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

const FILLERS = 260

function makeSigilData({ fillers = FILLERS } = {}) {
  const data = {
    _attribution: { source: 'Warframe Wiki' },
    'Alad V Sigil': { Name: 'Alad V Sigil', Image: 'AladVSigil(SxWhite).png', Link: 'Sigils#Enemy Drop Sigils' },
    'Wreath Sigil': { Name: 'Wreath Sigil', Link: 'Sigil#Tactical Alert Sigils' },
    'Stoka Jade Sigil': { Name: 'Stoka Jade Sigil', Image: 'x.png' },
    'Lunar Renewal Snake Sigil': { Name: 'Lunar Renewal Snake Sigil', Image: 'y.png' },
    'Zariman Sigil': { Name: 'Zariman Sigil', Image: 'z.png' },
    'Big Bytes Pizza Sigil': { Name: 'Big Bytes Pizza Sigil', Image: 'bb.png' },
    'Shroud of Dynar Sigil': { Name: 'Shroud of Dynar Sigil', Image: 's.png', Link: 'Sigils#Event Sigils' },
  }
  for (let i = 0; i < fillers; i++) {
    data[`Filler Sigil ${i}`] = { Name: `Filler Sigil ${i}`, Link: 'Sigils#Event Sigils' }
  }
  return data
}

const SIGILS_PAGE_TEXT = [
  'Some intro text.',
  '==[[Syndicate|Faction Syndicate Sigils]]==',
  '===[[Steel Meridian]]===',
  '{{SigilBox',
  '| image = SM.png',
  '| link  = Steel Meridian',
  '| name  = Defiance Sigil',
  '}}',
  '==[[Amir#Fables_&_Frontiers|Fables & Frontiers Store]] Sigils==',
  '{{SigilBox',
  '| image = BB.png',
  '| link  = x',
  '| name  = Big Bytes Pizza Sigil',
  '}}',
  '==Xbox One Bundle Sigils==',
  '{{SigilBox',
  '| image = x.png',
  '| link  = x',
  '| name  = Stoka Jade Sigil',
  '}}',
  '==Lunar Renewal Sigils==',
  '{{SigilBox',
  '| image = y.png',
  '| link  = x',
  '| name  = Lunar Renewal Snake Sigil',
  '}}',
].join('\n') + '\n'

function setupRoot({ withPages = true, sigilData } = {}) {
  const root = makeTempSync('wiki-sigils-root-')
  const moduleDir = path.join(root, 'wiki_xml_export', 'module-json')
  fs.mkdirSync(moduleDir, { recursive: true })
  if (sigilData !== undefined) {
    fs.writeFileSync(path.join(moduleDir, 'Module_Sigils_data.json'),
      typeof sigilData === 'string' ? sigilData : JSON.stringify(sigilData))
  }
  if (withPages) {
    const pages = [
      { title: 'Some Page', text: 'not the sigils page' },
      { title: 'Sigils', text: SIGILS_PAGE_TEXT },
    ].map(page => JSON.stringify(page)).join('\n') + '\n'
    fs.mkdirSync(path.join(root, 'wiki_store'), { recursive: true })
    fs.writeFileSync(path.join(root, 'wiki_store', 'pages.jsonl'), pages)
  }
  return root
}

function writeCurrent(outDir, data) {
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'wiki-sigils-acquisition.json'), JSON.stringify(data, null, 2) + '\n')
}

function runScript({ root, outDir } = {}) {
  const env = { ...process.env }
  if (root !== undefined) env.WIKI_ROOT = root
  else delete env.WIKI_ROOT
  if (outDir !== undefined) env.OUT_DIR = outDir
  else delete env.OUT_DIR
  try {
    const stdout = execFileSync('node', [SCRIPT], { env, encoding: 'utf8' })
    return { ok: true, stdout }
  } catch (err) {
    return { ok: false, status: err.status, stdout: String(err.stdout || ''), stderr: String(err.stderr || '') }
  }
}

function readOut(outDir) {
  return JSON.parse(fs.readFileSync(path.join(outDir, 'wiki-sigils-acquisition.json'), 'utf8'))
}

function summaryLine(stdout) {
  return stdout.split('\n').find(l => l.startsWith('Sigils: '))
}

test('section tag wins, heading fallback, and uncategorized sigil is included', () => {
  const root = setupRoot({ sigilData: makeSigilData() })
  const outDir = makeTempSync('wiki-sigils-out-')
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)

  const data = readOut(outDir)
  assert.equal(data['Alad V Sigil'], 'Enemy Drop Sigils', 'section tag from Link')
  assert.equal(data['Wreath Sigil'], 'Tactical Alert Sigils', 'section tag from Sigil#Link')
  assert.equal(data['Lunar Renewal Snake Sigil'], 'Lunar Renewal Sigils', 'heading fallback')
  assert.equal(data['Big Bytes Pizza Sigil'], 'Fables & Frontiers Store Sigils', 'cleaned [[Amir#...|Label]] heading')
  assert.equal(Object.keys(data).length, FILLERS + 7, 'expected all named sigils plus all fillers')

  assert.equal(data['Zariman Sigil'], 'Uncategorized')
  assert.match(res.stdout, /Uncategorized \(no category on the wiki\): Zariman Sigil/)
  assert.equal(summaryLine(res.stdout), `Sigils: ${FILLERS + 7} total, ${FILLERS + 7} added, 0 changed, 1 under Uncategorized (no category on the wiki).`)
})

test('sigils without a wiki category are kept, including an existing category', () => {
  const sigilData = makeSigilData()
  sigilData['No Category Sigil'] = { Name: 'No Category Sigil' }
  const root = setupRoot({ sigilData })
  const outDir = makeTempSync('wiki-sigils-out-')
  writeCurrent(outDir, { 'Zariman Sigil': 'Existing category' })
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const data = readOut(outDir)
  assert.equal(data['No Category Sigil'], 'Uncategorized')
  assert.equal(data['Zariman Sigil'], 'Existing category')
})

test('a doubled hash mark in the wiki link does not leak into the category', () => {
  const sigilData = makeSigilData()
  sigilData['Will Sigil'] = { Name: 'Will Sigil', Link: 'Sigils##Arbiters of Hexis' }
  sigilData['Truth Sigil'] = { Name: 'Truth Sigil', Link: 'Sigils#  #Arbiters of Hexis ' }
  const root = setupRoot({ sigilData })
  const outDir = makeTempSync('wiki-sigils-out-')
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const data = readOut(outDir)
  assert.equal(data['Will Sigil'], 'Arbiters of Hexis')
  assert.equal(data['Truth Sigil'], 'Arbiters of Hexis')
  const stray = Object.values(data).filter(v => v.startsWith('#'))
  assert.equal(stray.length, 0, 'categories starting with a hash mark: ' + JSON.stringify(stray.slice(0, 5)))
})

test('capital letters: current spelling kept when the wiki differs only in case', () => {
  const root = setupRoot({ sigilData: makeSigilData() })
  const outDir = makeTempSync('wiki-sigils-out-')
  const current = { 'Stoka Jade Sigil': 'XBox One Bundle Sigils' }
  for (let i = 0; i < FILLERS; i++) current[`Filler Sigil ${i}`] = 'Event Sigils'
  writeCurrent(outDir, current)

  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const data = readOut(outDir)
  assert.equal(data['Stoka Jade Sigil'], 'XBox One Bundle Sigils', 'current case must win')
})

test('carry over: hand-kept entries survive unchanged and are named in the log', () => {
  const root = setupRoot({ sigilData: makeSigilData() })
  const outDir = makeTempSync('wiki-sigils-out-')
  const current = {
    'Winter Solstice Sigil': 'Community Event Sigils',
    'The Sergeant Sigil': 'Event Sigils',
    'Tenno Translator Emblem': 'Emblems',
  }
  for (let i = 0; i < FILLERS; i++) current[`Filler Sigil ${i}`] = 'Event Sigils'
  writeCurrent(outDir, current)

  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const data = readOut(outDir)
  assert.equal(data['Winter Solstice Sigil'], 'Community Event Sigils', 'Winter Solstice Sigil must survive')
  assert.equal(data['The Sergeant Sigil'], 'Event Sigils')
  assert.equal(data['Tenno Translator Emblem'], 'Emblems')
  assert.match(res.stdout, /Kept from the older file \(not on the wiki's sigil data page\): /)
  const keptLine = res.stdout.split('\n').find(l => l.startsWith('Kept from the older file'))
  for (const name of ['Winter Solstice Sigil', 'The Sergeant Sigil', 'Tenno Translator Emblem']) {
    assert.ok(keptLine.includes(name), `kept line should name ${name}: ${keptLine}`)
  }
})

test('typo dropped: "X Sigil Sigil" entry removed when "X Sigil" is on the wiki', () => {
  const root = setupRoot({ sigilData: makeSigilData() })
  const outDir = makeTempSync('wiki-sigils-out-')
  const current = { 'Shroud of Dynar Sigil Sigil': 'Event Sigils' }
  for (let i = 0; i < FILLERS; i++) current[`Filler Sigil ${i}`] = 'Event Sigils'
  writeCurrent(outDir, current)

  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const data = readOut(outDir)
  assert.ok(!('Shroud of Dynar Sigil Sigil' in data), 'typo entry must be dropped')
  assert.equal(data['Shroud of Dynar Sigil'], 'Event Sigils', 'the real entry must be there')
})

test('changed category in the wiki data counts as changed and wins', () => {
  const root = setupRoot({ sigilData: makeSigilData() })
  const outDir = makeTempSync('wiki-sigils-out-')
  const current = { 'Alad V Sigil': 'Some Old Category' }
  for (let i = 0; i < FILLERS; i++) current[`Filler Sigil ${i}`] = 'Event Sigils'
  writeCurrent(outDir, current)

  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const data = readOut(outDir)
  assert.equal(data['Alad V Sigil'], 'Enemy Drop Sigils')
  assert.equal(summaryLine(res.stdout), `Sigils: ${FILLERS + 7} total, 6 added, 1 changed, 1 under Uncategorized (no category on the wiki).`)
})

test('running twice gives byte-identical output', () => {
  const root = setupRoot({ sigilData: makeSigilData() })
  const outDir = makeTempSync('wiki-sigils-out-')
  const first = runScript({ root, outDir })
  assert.equal(first.ok, true, first.stdout + first.stderr)
  const before = fs.readFileSync(path.join(outDir, 'wiki-sigils-acquisition.json'))
  const second = runScript({ root, outDir })
  assert.equal(second.ok, true, second.stdout + second.stderr)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(outDir, 'wiki-sigils-acquisition.json')), before), 0)
})

test('failures: too few entries, missing input, invalid JSON each exit 1, one plain sentence, output untouched', () => {
  const cases = [
    { name: 'too few entries', setup: () => setupRoot({ sigilData: makeSigilData({ fillers: 3 }) }), fewFillers: true },
    { name: 'missing sigil data file', setup: () => setupRoot({ sigilData: undefined }) },
    { name: 'invalid JSON in sigil data', setup: () => setupRoot({ sigilData: '{not json' }) },
  ]
  for (const testCase of cases) {
    const root = testCase.setup()
    const outDir = makeTempSync('wiki-sigils-out-')
    const current = {}
    const fillers = testCase.fewFillers ? 3 : FILLERS
    for (let i = 0; i < fillers; i++) current[`Filler Sigil ${i}`] = 'Event Sigils'
    writeCurrent(outDir, current)
    const sentinel = fs.readFileSync(path.join(outDir, 'wiki-sigils-acquisition.json'))

    const res = runScript({ root, outDir })
    assert.equal(res.ok, false, `${testCase.name}: should have failed`)
    assert.equal(res.status, 1, `${testCase.name}: exit status`)
    const lines = res.stdout.split('\n').filter(l => l.trim())
    assert.equal(lines.length, 1, `${testCase.name}: expected one plain sentence, got: ${res.stdout}`)
    assert.equal(Buffer.compare(fs.readFileSync(path.join(outDir, 'wiki-sigils-acquisition.json')), sentinel), 0,
      `${testCase.name}: output file was touched`)
    assert.equal(fs.existsSync(path.join(outDir, 'wiki-sigils-acquisition.json.tmp')), false,
      `${testCase.name}: temp file left behind`)
  }
})

test('missing pages.jsonl still succeeds: heading fallback skipped and noted', () => {
  const root = setupRoot({ withPages: false, sigilData: makeSigilData() })
  const outDir = makeTempSync('wiki-sigils-out-')
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)

  const data = readOut(outDir)
  assert.equal(data['Alad V Sigil'], 'Enemy Drop Sigils', 'section tags still work')
  assert.equal(data['Lunar Renewal Snake Sigil'], 'Uncategorized', 'heading fallback must be skipped')
  assert.match(res.stdout, /Heading fallback was skipped/)
  const uncategorizedLine = res.stdout.split('\n').find(l => l.startsWith('Uncategorized'))
  assert.ok(uncategorizedLine.includes('Lunar Renewal Snake Sigil'), `uncategorized line should name it: ${uncategorizedLine}`)
})

test('no Sigils page in pages.jsonl: heading fallback skipped, run still succeeds', () => {
  const root = makeTempSync('wiki-sigils-root-')
  const moduleDir = path.join(root, 'wiki_xml_export', 'module-json')
  fs.mkdirSync(moduleDir, { recursive: true })
  fs.writeFileSync(path.join(moduleDir, 'Module_Sigils_data.json'), JSON.stringify(makeSigilData()))
  fs.mkdirSync(path.join(root, 'wiki_store'), { recursive: true })
  fs.writeFileSync(path.join(root, 'wiki_store', 'pages.jsonl'),
    JSON.stringify({ title: 'Some Page', text: 'no sigils here' }) + '\n')

  const outDir = makeTempSync('wiki-sigils-out-')
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  assert.match(res.stdout, /Heading fallback was skipped/)
})

test('missing WIKI_ROOT exits 1 with one plain sentence', () => {
  const res = runScript({ root: undefined, outDir: makeTempSync('wiki-sigils-out-') })
  assert.equal(res.ok, false)
  assert.equal(res.status, 1)
  const lines = res.stdout.split('\n').filter(l => l.trim())
  assert.equal(lines.length, 1, res.stdout)
})

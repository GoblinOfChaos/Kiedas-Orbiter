import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// TASK-162-2: offline tests for the DE PublicExport watcher. All data is made
// up here; no network is used. Temporary state folders are created under
// tests/ and removed afterwards.

const { parseIndex, extractItems, compareSnapshots, plainReport, runWatch } =
  await import('../scripts/de-watch.mjs')

const testDir = path.dirname(fileURLToPath(import.meta.url))

const INDEX_TEXT = [
  'ExportWarframes_en.json!hash-warframes-1',
  '',
  'ExportAbilities_en.json!hash-abilities-1',
  'ExportManifest.json!hash-manifest-1',
  ''
].join('\n')

function fileData() {
  return {
    ExportWarframes: [
      { uniqueName: '/Lotus/Warframes/Excalibur', name: 'Excalibur' },
      { uniqueName: '/Lotus/Warframes/Mag', name: 'Mag', excludeFromCodex: true },
      { uniqueName: '/Lotus/Warframes/Loki', name: 'Loki', codexSecret: true },
      { uniqueName: '/Lotus/Warframes/NoName' }
    ],
    ExportAbilities: [
      { uniqueName: '/Lotus/Abilities/SlashDash', name: 'Slash Dash' }
    ],
    ExportManifest: ['texture/path/one.png', 'texture/path/two.png'],
    SomeDictionary: { key: 'value' },
    NoUniqueNames: [{ a: 1 }, { a: 2 }]
  }
}

function snapshot(files, items) {
  return { files, items }
}

function makeTmp(name) {
  return fs.mkdtempSync(path.join(testDir, `tmp-${name}-`))
}

function cleanupTmp(dir) {
  fs.rmSync(dir, { recursive: true, force: true })
}

// --- parseIndex -------------------------------------------------------------

test('parseIndex splits lines on the first ! and keeps the entry', () => {
  const parsed = parseIndex(INDEX_TEXT)
  assert.equal(Object.keys(parsed.files).length, 3)
  assert.equal(parsed.files['ExportWarframes_en.json'].hash, 'hash-warframes-1')
  assert.equal(parsed.files['ExportWarframes_en.json'].entry, 'ExportWarframes_en.json!hash-warframes-1')
  assert.equal(parsed.files['ExportManifest.json'].hash, 'hash-manifest-1')
})

test('parseIndex ignores blank lines and lines without a !', () => {
  const parsed = parseIndex('ExportA_en.json!hash-a\n\njust some text\n\n')
  assert.equal(Object.keys(parsed.files).length, 1)
  assert.equal(parsed.files['ExportA_en.json'].hash, 'hash-a')
})

// --- extractItems -----------------------------------------------------------

test('extractItems keeps only lists of objects with a string uniqueName', () => {
  const items = extractItems(fileData())
  assert.ok(items.ExportWarframes, 'warframe list missing')
  assert.ok(items.ExportAbilities, 'ability list missing')
  assert.equal(items.ExportManifest, undefined, 'texture list must be skipped')
  assert.equal(items.SomeDictionary, undefined, 'dictionary must be skipped')
  assert.equal(items.NoUniqueNames, undefined, 'list without uniqueName must be skipped')
  assert.equal(Object.keys(items.ExportWarframes).length, 4)
})

test('extractItems name falls back to uniqueName and hidden flag is exact', () => {
  const items = extractItems(fileData())
  assert.equal(items.ExportWarframes['/Lotus/Warframes/Excalibur'].name, 'Excalibur')
  assert.equal(items.ExportWarframes['/Lotus/Warframes/Excalibur'].hidden, false)
  assert.equal(items.ExportWarframes['/Lotus/Warframes/NoName'].name, '/Lotus/Warframes/NoName')
  assert.equal(items.ExportWarframes['/Lotus/Warframes/Mag'].hidden, true, 'excludeFromCodex must hide')
  assert.equal(items.ExportWarframes['/Lotus/Warframes/Loki'].hidden, true, 'codexSecret must hide')
})

// --- compareSnapshots ---------------------------------------------------------

function list(names, namePrefix) {
  const items = {}
  for (const n of names) {
    items[n] = { name: namePrefix ? namePrefix + n : n, hidden: false }
  }
  return items
}

test('compareSnapshots reports added, removed, shrunken and file changes', () => {
  const oldSnap = snapshot(
    { 'A.json': 'h1', 'B.json': 'h2', 'C.json': 'h3' },
    {
      'A.json::ExportWarframes': list(['/X/One', '/X/Two', '/X/Three', '/X/Four', '/X/Five', '/X/Six', '/X/Seven'], 'n'),
      'B.json::ExportMisc': list(['/Y/Keep'], 'n')
    })
  const newSnap = snapshot(
    { 'A.json': 'h1b', 'B.json': 'h2', 'D.json': 'h4' },
    {
      'A.json::ExportWarframes': list(['/X/One', '/X/Two', '/X/Three', '/X/Four'], 'n'),
      'B.json::ExportMisc': list(['/Y/Keep'], 'n'),
      'D.json::ExportNew': list(['/Z/Fresh'], 'n')
    })
  const diff = compareSnapshots(oldSnap, newSnap)
  assert.equal(diff.changedFiles.length, 1, JSON.stringify(diff.changedFiles))
  assert.equal(diff.changedFiles[0], 'A.json')
  assert.equal(diff.newFiles.length, 1)
  assert.equal(diff.newFiles[0], 'D.json')
  assert.equal(diff.lostFiles.length, 1)
  assert.equal(diff.lostFiles[0], 'C.json')
  assert.equal(diff.addedItems.length, 1, JSON.stringify(diff.addedItems.slice(0, 5)))
  assert.equal(diff.addedItems[0].list, 'D.json::ExportNew')
  assert.equal(diff.addedItems[0].uniqueName, '/Z/Fresh')
  assert.equal(diff.addedItems[0].hidden, false)
  assert.equal(diff.removedItems.length, 3, JSON.stringify(diff.removedItems.slice(0, 5)))
  assert.equal(diff.removedItems[0].name, 'n/X/Five')
  assert.equal(diff.shrunkLists.length, 1, JSON.stringify(diff.shrunkLists))
  assert.equal(diff.shrunkLists[0].list, 'A.json::ExportWarframes')
  assert.equal(diff.shrunkLists[0].before, 7)
  assert.equal(diff.shrunkLists[0].after, 4)
})

test('a list that lost 1 of 100 items is NOT shrunk; 3 of 10 is shrunk', () => {
  const old100 = list(Array.from({ length: 100 }, (_, i) => '/Q/' + i), 'n')
  const new100 = list(Array.from({ length: 100 }, (_, i) => '/Q/' + i).slice(1), 'n')
  const diffSmall = compareSnapshots(
    snapshot({ 'A.json': 'h' }, { 'A.json::ExportStuff': old100 }),
    snapshot({ 'A.json': 'h' }, { 'A.json::ExportStuff': new100 }))
  assert.equal(diffSmall.shrunkLists.length, 0, 'losing 1 of 100 must not be a shrink')

  const old10 = list(Array.from({ length: 10 }, (_, i) => '/Q/' + i), 'n')
  const new7 = list(Array.from({ length: 10 }, (_, i) => '/Q/' + i).slice(3), 'n')
  const diffBig = compareSnapshots(
    snapshot({ 'A.json': 'h' }, { 'A.json::ExportStuff': old10 }),
    snapshot({ 'A.json': 'h' }, { 'A.json::ExportStuff': new7 }))
  assert.equal(diffBig.shrunkLists.length, 1, 'losing 3 of 10 must be a shrink')
})

test('compareSnapshots returns everything empty when oldSnap is null', () => {
  const newSnap = snapshot({ 'A.json': 'h' }, { 'A.json::ExportStuff': list(['/Q/One'], 'n') })
  const diff = compareSnapshots(null, newSnap)
  for (const key of ['addedItems', 'removedItems', 'shrunkLists', 'changedFiles', 'newFiles', 'lostFiles']) {
    assert.equal(diff[key].length, 0, key + ' must be empty on the first run')
  }
})

test('compareSnapshots sorts items by list then uniqueName', () => {
  const oldSnap = snapshot({ 'A.json': 'h' }, { 'A.json::L': list(['/B/2', '/A/2', '/A/1'], 'n') })
  const newSnap = snapshot({ 'A.json': 'h' }, {})
  const diff = compareSnapshots(oldSnap, newSnap)
  const order = diff.removedItems.map(r => r.uniqueName)
  assert.equal(order.join(','), '/A/1,/A/2,/B/2', JSON.stringify(order))
})

// --- plainReport ---------------------------------------------------------------

test('plainReport says nothing changed and lists nothing otherwise', () => {
  const empty = plainReport(compareSnapshots(null, snapshot({}, {})), 'when')
  assert.match(empty, /Nothing changed in the game data\./)
  assert.equal(empty.split('\n').length, 2, 'expected only the when line and the nothing-changed line')
  const emptyNoWhen = plainReport(compareSnapshots(null, snapshot({}, {})), null)
  assert.equal(emptyNoWhen, 'Nothing changed in the game data.')
})

test('plainReport writes a summary line and one line per new and missing item', () => {
  const diff = {
    addedItems: [
      { list: 'A.json::ExportWarframes', uniqueName: '/X/New', name: 'Brand New', hidden: true },
      { list: 'A.json::ExportWarframes', uniqueName: '/X/New2', name: 'Second New', hidden: false }
    ],
    removedItems: [
      { list: 'B.json::ExportMisc', uniqueName: '/Y/Old', name: 'Gone Thing' }
    ],
    shrunkLists: [{ list: 'C.json::ExportStuff', before: 10, after: 5 }],
    changedFiles: ['A.json', 'C.json'],
    newFiles: [],
    lostFiles: []
  }
  const report = plainReport(diff, 'Checked 2026-12-02 10:00 UTC')
  const lines = report.split('\n')
  assert.match(lines[0], /Checked 2026-12-02 10:00 UTC/)
  assert.match(lines[1], /2 new items, 1 missing item, 1 shrunken list/)
  assert.match(report, /New item: Brand New \(in Warframes\), hidden in the game's codex/)
  assert.match(report, /New item: Second New \(in Warframes\)\n/m, 'not hidden: no codex note')
  assert.match(report, /Missing item: Gone Thing/)
  assert.match(report, /Stuff/)
})

test('plainReport caps item lines at 200 and says how many were left out', () => {
  const addedItems = []
  for (let i = 0; i < 205; i++) {
    addedItems.push({ list: 'A.json::ExportStuff', uniqueName: '/Q/' + i, name: 'Item ' + i, hidden: false })
  }
  const report = plainReport({ addedItems, removedItems: [], shrunkLists: [], changedFiles: [], newFiles: [], lostFiles: [] }, null)
  const lines = report.split('\n')
  assert.equal(lines.filter(l => l.startsWith('New item:')).length, 200)
  assert.match(report, /more items? left out/)
})

// --- runWatch ------------------------------------------------------------------

function fakeFetchers(state) {
  const dataFiles = {
    'ExportWarframes_en.json!hash-warframes-1': fileData(),
    'ExportAbilities_en.json!hash-abilities-1': { ExportAbilities: [{ uniqueName: '/Lotus/Abilities/SlashDash', name: 'Slash Dash' }] },
    'ExportManifest.json!hash-manifest-1': { ExportManifest: ['a.png'] }
  }
  return {
    fetchText: async (url) => {
      state.textUrls.push(url)
      return INDEX_TEXT
    },
    fetchJson: async (url) => {
      state.jsonUrls.push(url)
      const entry = url.split('/').pop()
      if (entry === 'ExportWarframes_en.json!hash-2') {
        return {
          ExportWarframes: [
            { uniqueName: '/Lotus/Warframes/Excalibur', name: 'Excalibur' },
            { uniqueName: '/Lotus/Warframes/NewFrame', name: 'New Frame' }
          ]
        }
      }
      const data = dataFiles[entry]
      if (!data) throw new Error('no fake data for ' + entry)
      return JSON.parse(JSON.stringify(data))
    }
  }
}

test('runWatch first run writes a baseline and reports nothing', async () => {
  const state = { textUrls: [], jsonUrls: [] }
  const fetchers = fakeFetchers(state)
  const dir = makeTmp('baseline')
  try {
    const result = await runWatch({ stateDir: dir, fetchText: fetchers.fetchText, fetchJson: fetchers.fetchJson, dry: false, now: '2026-12-02T10:00:00Z' })
    assert.equal(result.baseline, true)
    assert.equal(result.diff.addedItems.length, 0)
    assert.equal(result.downloaded.length, 3, JSON.stringify(result.downloaded))
    const snap = JSON.parse(await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8'))
    assert.equal(snap.files['ExportWarframes_en.json'], 'hash-warframes-1')
    assert.ok(snap.items['ExportWarframes_en.json::ExportWarframes']['/Lotus/Warframes/Excalibur'])
    assert.ok(snap.items['ExportAbilities_en.json::ExportAbilities'])
    assert.equal(snap.items['ExportManifest.json::ExportManifest'], undefined, 'texture list is not an item list')
    const latest = JSON.parse(await fsp.readFile(path.join(dir, 'latest.json'), 'utf8'))
    assert.ok(latest.checkedAt)
    assert.equal(latest.addedItems.length, 0)
    const reports = fs.readdirSync(path.join(dir, 'reports'))
    assert.equal(reports.length, 1)
    assert.match(reports[0], /^de-2026-12-02-/)
    assert.match(await fsp.readFile(path.join(dir, 'reports', reports[0]), 'utf8'), /Nothing changed/)
    assert.match(result.report, /Nothing changed/)
  } finally {
    cleanupTmp(dir)
  }
})

test('runWatch second run downloads only changed files and reports the new item', async () => {
  const state = { textUrls: [], jsonUrls: [] }
  const fetchers = fakeFetchers(state)
  const dir = makeTmp('second')
  try {
    await runWatch({ stateDir: dir, fetchText: fetchers.fetchText, fetchJson: fetchers.fetchJson, dry: false, now: '2026-12-02T10:00:00Z' })
    state.jsonUrls.length = 0
    // The index now says warframes are on hash-2; the overridden fetchText
    // serves that index, and the fake fetcher serves the changed file.
    fetchers.fetchText = async () =>
      INDEX_TEXT.replace('ExportWarframes_en.json!hash-warframes-1', 'ExportWarframes_en.json!hash-2')
    const result = await runWatch({ stateDir: dir, fetchText: fetchers.fetchText, fetchJson: fetchers.fetchJson, dry: false, now: '2026-12-02T11:00:00Z' })
    assert.equal(result.baseline, false)
    assert.equal(result.downloaded.length, 1, JSON.stringify(result.downloaded))
    assert.equal(result.downloaded[0], 'ExportWarframes_en.json')
    assert.equal(state.jsonUrls.length, 1)
    assert.ok(state.jsonUrls[0].endsWith('/ExportWarframes_en.json!hash-2'), state.jsonUrls[0])
    assert.equal(result.diff.addedItems.length, 1, JSON.stringify(result.diff.addedItems.slice(0, 3)))
    assert.equal(result.diff.addedItems[0].name, 'New Frame')
    assert.equal(result.diff.addedItems[0].list, 'ExportWarframes_en.json::ExportWarframes')
    assert.match(result.report, /New item: New Frame/)
    // Unchanged files kept their old items in the new snapshot.
    const snap = JSON.parse(await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8'))
    assert.ok(snap.items['ExportAbilities_en.json::ExportAbilities']['/Lotus/Abilities/SlashDash'], 'unchanged file lost its items')
    assert.equal(snap.files['ExportWarframes_en.json'], 'hash-2')
  } finally {
    cleanupTmp(dir)
  }
})

test('runWatch keeps snapshot.json byte for byte when fetchJson throws', async () => {
  const state = { textUrls: [], jsonUrls: [] }
  const fetchers = fakeFetchers(state)
  const dir = makeTmp('failure')
  try {
    await runWatch({ stateDir: dir, fetchText: fetchers.fetchText, fetchJson: fetchers.fetchJson, dry: false, now: '2026-12-02T10:00:00Z' })
    const before = await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8')
    // Change one hash so the watcher tries to download that file, then the
    // download fails.
    const changedIndexFetch = async () =>
      INDEX_TEXT.replace('ExportWarframes_en.json!hash-warframes-1', 'ExportWarframes_en.json!hash-2')
    const failing = async () => { throw new Error('network down') }
    await assert.rejects(
      runWatch({ stateDir: dir, fetchText: changedIndexFetch, fetchJson: failing, dry: false, now: '2026-12-02T12:00:00Z' }),
      err => err instanceof Error && /Could not download/.test(err.message))
    const after = await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8')
    assert.equal(after, before, 'snapshot.json must be untouched when a download fails')
    // The index failing must throw too, in plain English.
    const failingText = async () => { throw new Error('no route to host') }
    await assert.rejects(
      runWatch({ stateDir: dir, fetchText: failingText, fetchJson: fetchers.fetchJson, dry: false, now: '2026-12-02T12:00:00Z' }),
      err => err instanceof Error && /index file/.test(err.message))
  } finally {
    cleanupTmp(dir)
  }
})

test('runWatch with dry writes nothing anywhere', async () => {
  const state = { textUrls: [], jsonUrls: [] }
  const fetchers = fakeFetchers(state)
  const dir = makeTmp('dry')
  try {
    const result = await runWatch({ stateDir: dir, fetchText: fetchers.fetchText, fetchJson: fetchers.fetchJson, dry: true, now: '2026-12-02T10:00:00Z' })
    assert.equal(result.baseline, true)
    const entries = fs.readdirSync(dir)
    assert.equal(entries.length, 0, 'a dry run must not write anything: ' + JSON.stringify(entries))
  } finally {
    cleanupTmp(dir)
  }
})

test('runWatch dry against an existing snapshot compares without writing', async () => {
  const state = { textUrls: [], jsonUrls: [] }
  const fetchers = fakeFetchers(state)
  const dir = makeTmp('dry2')
  try {
    await runWatch({ stateDir: dir, fetchText: fetchers.fetchText, fetchJson: fetchers.fetchJson, dry: false, now: '2026-12-02T10:00:00Z' })
    const before = await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8')
    const changedIndexFetch = async () => INDEX_TEXT.replace('ExportWarframes_en.json!hash-warframes-1', 'ExportWarframes_en.json!hash-2')
    const result = await runWatch({ stateDir: dir, fetchText: changedIndexFetch, fetchJson: fetchers.fetchJson, dry: true, now: '2026-12-02T13:00:00Z' })
    assert.equal(result.baseline, false)
    assert.equal(result.diff.addedItems.length, 1)
    const after = await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8')
    assert.equal(after, before, 'dry run must not touch the snapshot')
  } finally {
    cleanupTmp(dir)
  }
})

// --- TASK-231 Part 1: control chars & unreadable file isolation --------------

test('runWatch reads a DE file containing a raw tab or control char inside a string', async () => {
  const index = [
    'ExportWarframes_en.json!hash-w-tab',
    'ExportAbilities_en.json!hash-a-1',
  ].join('\n')
  const rawWarframesWithTab = '{"ExportWarframes":[{"uniqueName":"/Lotus/Warframes/TabFrame","name":"Tab\tFrame\x01"}]}'
  const fetchText = async () => index
  const fetchJson = async (url) => {
    const entry = url.split('/').pop()
    if (entry === 'ExportWarframes_en.json!hash-w-tab') return rawWarframesWithTab
    if (entry === 'ExportAbilities_en.json!hash-a-1') {
      return { ExportAbilities: [{ uniqueName: '/Lotus/Abilities/SlashDash', name: 'Slash Dash' }] }
    }
    throw new Error('unexpected ' + entry)
  }
  const dir = makeTmp('ctrlchar')
  try {
    const result = await runWatch({ stateDir: dir, fetchText, fetchJson, dry: false, now: '2026-12-14T10:00:00Z' })
    assert.equal(result.baseline, true)
    assert.equal(result.downloaded.length, 2)
    const snap = JSON.parse(await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8'))
    assert.equal(snap.items['ExportWarframes_en.json::ExportWarframes']['/Lotus/Warframes/TabFrame'].name, 'TabFrame')
  } finally {
    cleanupTmp(dir)
  }
})

test('runWatch reports one unreadable file by name, skips its snapshot update, and compares other files', async () => {
  const index1 = [
    'ExportWarframes_en.json!hash-w-1',
    'ExportAbilities_en.json!hash-a-1',
  ].join('\n')
  const index2 = [
    'ExportWarframes_en.json!hash-w-2',
    'ExportAbilities_en.json!hash-a-2',
  ].join('\n')
  let run = 1
  const fetchText = async () => (run === 1 ? index1 : index2)
  const fetchJson = async (url) => {
    const entry = url.split('/').pop()
    if (entry === 'ExportWarframes_en.json!hash-w-1') {
      return { ExportWarframes: [{ uniqueName: '/Lotus/Warframes/Excalibur', name: 'Excalibur' }] }
    }
    if (entry === 'ExportAbilities_en.json!hash-a-1') {
      return { ExportAbilities: [{ uniqueName: '/Lotus/Abilities/SlashDash', name: 'Slash Dash' }] }
    }
    if (entry === 'ExportWarframes_en.json!hash-w-2') {
      return '{broken json not valid'
    }
    if (entry === 'ExportAbilities_en.json!hash-a-2') {
      return {
        ExportAbilities: [
          { uniqueName: '/Lotus/Abilities/SlashDash', name: 'Slash Dash' },
          { uniqueName: '/Lotus/Abilities/RadialBlind', name: 'Radial Blind' },
        ],
      }
    }
    throw new Error('unexpected ' + entry)
  }
  const dir = makeTmp('onebroken')
  try {
    await runWatch({ stateDir: dir, fetchText, fetchJson, dry: false, now: '2026-12-14T10:00:00Z' })
    run = 2
    const result = await runWatch({ stateDir: dir, fetchText, fetchJson, dry: false, now: '2026-12-14T11:00:00Z' })
    assert.ok(Array.isArray(result.failedFiles), 'result.failedFiles should be an array')
    assert.equal(result.failedFiles.length, 1)
    assert.equal(result.failedFiles[0].fileName, 'ExportWarframes_en.json')
    assert.match(result.report, /ExportWarframes_en\.json/)
    assert.equal(result.diff.addedItems.length, 1)
    assert.equal(result.diff.addedItems[0].name, 'Radial Blind')
    assert.equal(result.diff.removedItems.length, 0, 'broken file must not cause false removed items')
    const snap = JSON.parse(await fsp.readFile(path.join(dir, 'snapshot.json'), 'utf8'))
    assert.equal(snap.files['ExportWarframes_en.json'], 'hash-w-1', 'broken file hash must not be saved')
    assert.equal(snap.files['ExportAbilities_en.json'], 'hash-a-2', 'good file hash must be saved')
  } finally {
    cleanupTmp(dir)
  }
})

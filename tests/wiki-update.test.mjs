import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { runUpdate, compareStores, defaultItemRouteCommands } from '../scripts/wiki-update.mjs'

const OLD_PAGES = [
  { title: 'Page A', ns: 0, timestamp: '2026-11-22T00:00:00Z', wikitext: 'old A text' },
  { title: 'Page B', ns: 0, timestamp: '2026-11-22T00:00:00Z', wikitext: 'old B text' },
  { title: 'Module:Alpha/data', ns: 828, timestamp: '2026-11-22T00:00:00Z', wikitext: 'return {1,2}' },
  { title: 'Module:Beta/data', ns: 828, timestamp: '2026-11-22T00:00:00Z', wikitext: 'return {3,4}' },
].map(page => `${JSON.stringify(page)}\n`).join('')

const NEW_PAGES = [
  { title: 'Page A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'new A text' },
  { title: 'Page C', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'added C text' },
  { title: 'Module:Alpha/data', ns: 828, timestamp: '2026-12-01T00:00:00Z', wikitext: 'return {1,2}' },
  { title: 'Module:Beta/data', ns: 828, timestamp: '2026-12-01T00:00:00Z', wikitext: 'return {3,5}' },
].map(page => `${JSON.stringify(page)}\n`).join('')

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function makeBundled(dir, modulesObj, generatedAt = '2026-11-22T00:00:00.000Z') {
  const modulesDir = path.join(dir, 'modules')
  fs.mkdirSync(modulesDir, { recursive: true })
  const entries = []
  for (const [file, content] of Object.entries(modulesObj)) {
    const gz = gzipSync(Buffer.from(content, 'utf8'), { level: 6 })
    fs.writeFileSync(path.join(modulesDir, file), gz)
    entries.push({
      title: `Module:${file.replace(/\.json\.gz$/, '')}`,
      file,
      kind: 'json',
      encoding: 'gzip',
      bytes: gz.length,
      sha256: sha256(gz),
      revid: null,
      timestamp: generatedAt,
    })
  }
  const index = { formatVersion: 1, snapshotDate: generatedAt.slice(0, 10), generatedAt, modules: entries }
  fs.writeFileSync(path.join(dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`)
}

async function makeTemp() {
  return fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-update-test-'))
}

async function setup() {
  const root = await makeTemp()
  const appDir = await makeTemp()
  const alphaOld = JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-11-22T00:00:00Z' },
    items: [{ name: 'A', tags: ['x', 'y'] }, { name: 'B', tags: ['z'] }],
  }, null, 2)
  const betaOld = JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-11-22T00:00:00Z' },
    items: [{ name: 'OldBeta' }],
  }, null, 2)

  write(path.join(root, 'wiki_store', 'pages.jsonl'), OLD_PAGES)
  write(path.join(root, 'wiki_store', 'redirects.json'), '{}\n')
  write(path.join(root, 'wiki_xml_export', 'module-json', 'Module_Alpha_data.json'), alphaOld)
  write(path.join(root, 'wiki_xml_export', 'module-json', 'Module_Beta_data.json'), betaOld)
  makeBundled(path.join(appDir, 'src-tauri', 'data', 'assets', 'wiki-store'), {
    'Module_Alpha_data.json.gz': alphaOld,
    'Module_Beta_data.json.gz': betaOld,
  }, '2026-11-22T00:00:00.000Z')
  write(path.join(appDir, 'src', 'keep.js'), 'export const x = 1\n')
  return { root, appDir, alphaOld, betaOld }
}

function snapshot(dir) {
  const out = new Map()
  if (!fs.existsSync(dir)) return out
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else out.set(path.relative(dir, full), fs.readFileSync(full))
    }
  }
  walk(dir)
  return out
}

function assertSameTree(before, after, label) {
  assert.equal(after.size, before.size, `${label}: file count changed (${[...after.keys()].slice(0, 10).join(', ')})`)
  for (const [name, content] of before) {
    assert.ok(after.has(name), `${label}: missing file ${name}`)
    assert.equal(Buffer.compare(after.get(name), content), 0, `${label}: content of ${name} changed`)
  }
}

function fakeFetch(root, body) {
  return {
    name: 'fetch',
    cmd: process.execPath,
    cwd: root,
    args: ['-e', body || "require('fs').mkdirSync('wiki_xml_export',{recursive:true});require('fs').writeFileSync('wiki_xml_export/fetched.txt','ok')"],
  }
}

function makeFakeBuilds(root, { pages = NEW_PAGES, alphaJson, betaJson, bundledTs = '2026-12-01T00:00:00.000Z' } = {}) {
  const workDir = path.join(root, 'wiki_xml_export', 'update-home', 'work')
  const alphaText = alphaJson ?? JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-12-01T00:00:00Z' },
    items: [{ name: 'B', tags: ['z'] }, { name: 'A', tags: ['y', 'x'] }],
  }, null, 2)
  const betaText = betaJson ?? JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-12-01T00:00:00Z' },
    items: [{ name: 'NewBeta' }],
  }, null, 2)

  return [
    {
      name: 'rebuild store',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', `
        const fs = require('fs'), path = require('path');
        const dir = ${JSON.stringify(path.join(workDir, 'wiki_store'))};
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'pages.jsonl'), ${JSON.stringify(pages)});
        fs.writeFileSync(path.join(dir, 'redirects.json'), '{}\\n');
      `],
    },
    {
      name: 'rebuild module-json',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', `
        const fs = require('fs'), path = require('path');
        const dir = ${JSON.stringify(path.join(workDir, 'module-json-raw'))};
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'Module_Alpha_data.json'), ${JSON.stringify(alphaText)});
        fs.writeFileSync(path.join(dir, 'Module_Beta_data.json'), ${JSON.stringify(betaText)});
      `],
    },
    {
      name: 'rebuild bundled store',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', `
        const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
        const settledDir = ${JSON.stringify(path.join(workDir, 'module-json'))};
        const outDir = ${JSON.stringify(path.join(workDir, 'bundled-raw'))};
        const modDir = path.join(outDir, 'modules');
        fs.mkdirSync(modDir, { recursive: true });
        const entries = [];
        for (const name of fs.readdirSync(settledDir).sort()) {
          const raw = fs.readFileSync(path.join(settledDir, name));
          const gz = zlib.gzipSync(raw, { level: 6 });
          const gzName = name + '.gz';
          fs.writeFileSync(path.join(modDir, gzName), gz);
          entries.push({
            title: 'Module:' + name.replace(/\\.json$/, ''),
            file: gzName,
            kind: 'json',
            encoding: 'gzip',
            bytes: gz.length,
            sha256: crypto.createHash('sha256').update(gz).digest('hex'),
            revid: null,
            timestamp: ${JSON.stringify(bundledTs)},
          });
        }
        fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ formatVersion: 1, snapshotDate: ${JSON.stringify(bundledTs.slice(0, 10))}, generatedAt: ${JSON.stringify(bundledTs)}, modules: entries }, null, 2) + '\\n');
      `],
    },
  ]
}

const alwaysPass = root => ({ name: 'always passing check', cmd: process.execPath, cwd: root, args: ['-e', 'process.exit(0)'] })
const alwaysFail = root => ({ name: 'always failing check', cmd: process.execPath, cwd: root, args: ['-e', 'process.exit(1)'] })
const passOnOldContent = root => ({
  name: 'old-content check',
  cmd: process.execPath,
  cwd: root,
  args: ['-e', "const s=require('fs').readFileSync('wiki_store/pages.jsonl','utf8');process.exit(s.includes('old A text')?0:1)"],
})

test('1. refuse on failure: restores all three live places and the whole fake app folder byte for byte', async () => {
  const { root, appDir } = await setup()
  const beforeStore = snapshot(path.join(root, 'wiki_store'))
  const beforeModules = snapshot(path.join(root, 'wiki_xml_export', 'module-json'))
  const beforeApp = snapshot(appDir)

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [passOnOldContent(root)],
  })

  assert.equal(result.refused, true)
  assert.equal(result.swapped, false)
  assert.equal(result.ok, false)
  assertSameTree(beforeStore, snapshot(path.join(root, 'wiki_store')), 'wiki_store')
  assertSameTree(beforeModules, snapshot(path.join(root, 'wiki_xml_export', 'module-json')), 'module-json')
  assertSameTree(beforeApp, snapshot(appDir), 'appDir')
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /old-content check/)
})

test('2. noise only: reordered arrays and new timestamp produce zero changed files and no swap', async () => {
  const { root, appDir, betaOld } = await setup()
  const beforeModules = snapshot(path.join(root, 'wiki_xml_export', 'module-json'))
  const beforeApp = snapshot(appDir)
  // Beta also only has a new timestamp (same content as betaOld).
  const betaNoisy = JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-12-01T00:00:00Z' },
    items: JSON.parse(betaOld).items,
  }, null, 2)

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: OLD_PAGES, betaJson: betaNoisy }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true)
  assert.equal(result.swapped, false)
  assert.equal(result.appFilesChanged.length, 0)
  assertSameTree(beforeModules, snapshot(path.join(root, 'wiki_xml_export', 'module-json')), 'module-json')
  assertSameTree(beforeApp, snapshot(appDir), 'appDir')
})

test('3. one real change: only the changed module and index.json change, hashes match, kept files keep old bytes', async () => {
  const { root, appDir } = await setup()
  const bundledDir = path.join(appDir, 'src-tauri', 'data', 'assets', 'wiki-store')
  const oldAlphaGz = fs.readFileSync(path.join(bundledDir, 'modules', 'Module_Alpha_data.json.gz'))

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true)
  assert.equal(result.swapped, true)
  assert.deepEqual(result.appFilesChanged.sort(), [
    'src-tauri/data/assets/wiki-store/index.json',
    'src-tauri/data/assets/wiki-store/modules/Module_Beta_data.json.gz',
  ])
  const newAlphaGz = fs.readFileSync(path.join(bundledDir, 'modules', 'Module_Alpha_data.json.gz'))
  assert.equal(Buffer.compare(oldAlphaGz, newAlphaGz), 0, 'noisy Alpha module should keep old bytes')

  const idx = JSON.parse(fs.readFileSync(path.join(bundledDir, 'index.json'), 'utf8'))
  for (const entry of idx.modules) {
    const fileBuf = fs.readFileSync(path.join(bundledDir, 'modules', entry.file))
    assert.equal(fileBuf.length, entry.bytes, `bytes mismatch for ${entry.file}`)
    assert.equal(sha256(fileBuf), entry.sha256, `sha256 mismatch for ${entry.file}`)
  }
})

test('4. scratch tidy-up: restores tests/.cache and evidence and logs screen diff', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, 'tests', '.cache', 'cached.json'), '{"v":1}\n')
  write(path.join(appDir, 'evidence', '38f.txt'), 'line 1\nold source line\n')
  const beforeCache = snapshot(path.join(appDir, 'tests', '.cache'))
  const beforeEvidence = snapshot(path.join(appDir, 'evidence'))

  const dirtyCheck = {
    name: 'scratch-writing check',
    cmd: process.execPath,
    cwd: appDir,
    args: ['-e', `
      const fs = require('fs');
      fs.writeFileSync('tests/.cache/cached.json', '{"v":2}\\n');
      fs.writeFileSync('tests/.cache/extra.json', '{"extra":true}\\n');
      // the screen text depends on which wiki is live, like the real Arcane screen check
      const live = fs.readFileSync(${JSON.stringify(path.join(root, 'wiki_store', 'pages.jsonl'))}, 'utf8');
      fs.writeFileSync('evidence/38f.txt', live.includes('Page C') ? 'line 1\\nnew source line\\n' : 'line 1\\nold source line\\n');
    `],
  }

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [dirtyCheck],
  })

  assert.equal(result.ok, true)
  assertSameTree(beforeCache, snapshot(path.join(appDir, 'tests', '.cache')), 'tests/.cache')
  assertSameTree(beforeEvidence, snapshot(path.join(appDir, 'evidence')), 'evidence')
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /What the screens would now say differently/)
  assert.match(logText, /38f\.txt/)
})

test('5. blast radius: touching a stray file in appDir refuses, rolls back, and names the file', async () => {
  const { root, appDir } = await setup()
  const beforeStore = snapshot(path.join(root, 'wiki_store'))
  const beforeModules = snapshot(path.join(root, 'wiki_xml_export', 'module-json'))
  const beforeBundled = snapshot(path.join(appDir, 'src-tauri', 'data', 'assets', 'wiki-store'))
  const strayCheck = {
    name: 'stray-touch check',
    cmd: process.execPath,
    cwd: appDir,
    args: ['-e', "require('fs').writeFileSync('src/keep.js', 'export const x = 999\\n')"],
  }

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [strayCheck],
  })

  assert.equal(result.refused, true)
  assert.equal(result.swapped, false)
  assertSameTree(beforeStore, snapshot(path.join(root, 'wiki_store')), 'wiki_store after rollback')
  assertSameTree(beforeModules, snapshot(path.join(root, 'wiki_xml_export', 'module-json')), 'module-json after rollback')
  assertSameTree(beforeBundled, snapshot(path.join(appDir, 'src-tauri', 'data', 'assets', 'wiki-store')), 'bundled store after rollback')
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /src\/keep\.js/)
})

test('6. dry run: touches nothing on disk, writes no log, creates no update-home', async () => {
  const { root, appDir } = await setup()
  const beforeRoot = snapshot(root)
  const beforeApp = snapshot(appDir)

  const result = await runUpdate({
    root, appDir, dry: true,
    fetchCommand: fakeFetch(root, 'process.exit(0)'),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true)
  assert.equal(result.swapped, false)
  assert.equal(result.logFile, null)
  assertSameTree(beforeRoot, snapshot(root), 'root')
  assertSameTree(beforeApp, snapshot(appDir), 'appDir')
  assert.equal(fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home')), false)
})

test('7. idempotent: second run with same fake inputs changes nothing', async () => {
  const { root, appDir } = await setup()
  const builds = makeFakeBuilds(root)
  const first = await runUpdate({ root, appDir, fetchCommand: fakeFetch(root), buildCommands: builds, itemRouteCommands: [], checkCommands: [alwaysPass(root)] })
  assert.equal(first.ok, true)
  assert.equal(first.swapped, true)

  const second = await runUpdate({ root, appDir, fetchCommand: fakeFetch(root), buildCommands: builds, itemRouteCommands: [], checkCommands: [alwaysPass(root)] })
  assert.equal(second.ok, true)
  assert.equal(second.swapped, false)
  assert.equal(second.appFilesChanged.length, 0)
})

test('8. shrink guard: far fewer pages or empty store refuses without swapping', async () => {
  const { root, appDir } = await setup()
  const onePage = `${JSON.stringify({ title: 'Page A', ns: 0, wikitext: 'only one' })}\n`
  const shrinkRes = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: onePage }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(shrinkRes.refused, true)
  assert.equal(shrinkRes.swapped, false)

  const emptyRes = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: '' }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(emptyRes.refused, true)
  assert.equal(emptyRes.swapped, false)
})

test('9. recovery: IN-PROGRESS marker restores backup before starting new run', async () => {
  const { root, appDir } = await setup()
  const backupDir = path.join(root, 'wiki_xml_export', 'update-home', 'backup')
  write(path.join(backupDir, 'wiki_store', 'pages.jsonl'), OLD_PAGES)
  write(path.join(backupDir, 'wiki_store', 'redirects.json'), '{}\n')
  write(path.join(backupDir, 'IN-PROGRESS'), JSON.stringify({ startedAt: '2026-12-01T00:00:00Z' }))
  // Simulate corrupted live store left by interrupted run.
  write(path.join(root, 'wiki_store', 'pages.jsonl'), 'CORRUPTED\n')

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: OLD_PAGES, betaJson: fs.readFileSync(path.join(root, 'wiki_xml_export', 'module-json', 'Module_Beta_data.json'), 'utf8') }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true)
  assert.ok(fs.readFileSync(path.join(root, 'wiki_store', 'pages.jsonl'), 'utf8').includes('old A text'))
  assert.match(fs.readFileSync(result.logFile, 'utf8'), /Recovered an interrupted earlier run/)
})

test('10. baseline-failing check does not block; failed build step refuses; compare lists correct', async () => {
  const { root, appDir } = await setup()
  const okRes = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysFail(root)],
  })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.swapped, true)
  assert.deepEqual(okRes.changed, ['Module:Beta/data', 'Page A'])
  assert.deepEqual(okRes.added, ['Page C'])
  assert.deepEqual(okRes.lost, ['Page B'])

  const builds = makeFakeBuilds(root)
  builds[1] = { name: 'rebuild module-json', cmd: process.execPath, cwd: root, args: ['-e', 'process.exit(3)'] }
  const failBuild = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: builds,
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(failBuild.refused, true)
  assert.equal(failBuild.swapped, false)
  assert.match(fs.readFileSync(failBuild.logFile, 'utf8'), /rebuild module-json/)
})

// Item details: the seller list the item screens show (TASK-162 stage 1b).
const VENDOR_REL = path.join('src-tauri', 'data', 'assets', 'data', 'wiki-vendors-acquisition.json')
function vendorSetup(appDir) {
  write(path.join(appDir, VENDOR_REL), JSON.stringify({ Item1: ['Baro'], AppOnly: ['Nightwave'] }, null, 2) + '\n')
}
function vendorBuild(root) {
  const workDir = path.join(root, 'wiki_xml_export', 'update-home', 'work')
  const page = JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-12-01T00:00:00Z' },
    Vendors: {
      Baro: { Offerings: [{ 1: 'Item1' }, { 1: 'Item2' }] },
      Market: { Offerings: [['Item1']] },
    },
  })
  return {
    name: 'rebuild vendor page',
    cmd: process.execPath,
    cwd: root,
    args: ['-e', "const fs=require('fs'),path=require('path');const d=" + JSON.stringify(path.join(workDir, 'module-json-raw')) + ";fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,'Module_Vendors_data.json')," + JSON.stringify(page) + ")"],
  }
}

test('11. seller list: new items and new sellers are added, nothing is removed, backup kept, log names them', async () => {
  const { root, appDir } = await setup()
  vendorSetup(appDir)
  const builds = makeFakeBuilds(root)
  builds.splice(1, 0, vendorBuild(root))
  const result = await runUpdate({ root, appDir, fetchCommand: fakeFetch(root), buildCommands: builds, itemRouteCommands: [], checkCommands: [alwaysPass(root)] })
  assert.equal(result.ok, true, result.reason)
  const live = JSON.parse(fs.readFileSync(path.join(appDir, VENDOR_REL), 'utf8'))
  assert.deepEqual(live.Item1, ['Baro', 'In-Game Market'])
  assert.deepEqual(live.Item2, ['Baro'])
  assert.deepEqual(live.AppOnly, ['Nightwave'])
  assert.ok(result.appFilesChanged.includes(VENDOR_REL.split(path.sep).join('/')))
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /New item with sellers: Item2: Baro/)
  assert.match(logText, /New seller for Item1: In-Game Market/)
  assert.ok(fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home', 'backup', 'vendors', 'wiki-vendors-acquisition.json')))
})

test('12. seller list: a failed check puts the old seller list back byte for byte', async () => {
  const { root, appDir } = await setup()
  vendorSetup(appDir)
  const before = fs.readFileSync(path.join(appDir, VENDOR_REL))
  const builds = makeFakeBuilds(root)
  builds.splice(1, 0, vendorBuild(root))
  const result = await runUpdate({ root, appDir, fetchCommand: fakeFetch(root), buildCommands: builds, itemRouteCommands: [], checkCommands: [passOnOldContent(root)] })
  assert.equal(result.refused, true)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(appDir, VENDOR_REL)), before), 0)
})

// Item routes: step 3g (TASK-162-5).
const ROUTE_RES_REL = 'src-tauri/data/assets/data/verified-routes.resources.json'
const ROUTE_COS_REL = 'src-tauri/data/assets/data/verified-routes.cosmetics.json'
const ROUTE_OTH_REL = 'src-tauri/data/assets/data/verified-routes.other.json'
const ROUTE_ALL_REL = 'src-tauri/data/assets/data/verified-routes.json'
const T38_REL = 'tests/t38-comparison.json'
const AUDIT_OUT_REL = 'scripts/wiki-audit/out/app-routes.json'
const SKIPPED_REL = 'scripts/wiki-audit/wiki-routes-skipped.md'

function itemRouteSetup(appDir) {
  write(path.join(appDir, T38_REL), JSON.stringify({ source: 'old', results: [{ name: 'Arcane A' }] }, null, 2) + '\n')
  write(path.join(appDir, ROUTE_RES_REL), JSON.stringify({
    '/Item/OldRes': { name: 'Old Resource', routes: [{ text: 'Drops on Earth' }] },
  }, null, 2) + '\n')
  write(path.join(appDir, ROUTE_COS_REL), JSON.stringify({
    '/Item/Cos1': { name: 'Cosmetic One', routes: [{ text: 'Old cosmetic route' }] },
  }, null, 2) + '\n')
  write(path.join(appDir, ROUTE_OTH_REL), JSON.stringify({
    '/Item/Oth1': { name: 'Other One', routes: [{ text: 'Old other route' }] },
  }, null, 2) + '\n')
  write(path.join(appDir, ROUTE_ALL_REL), JSON.stringify({
    '/Item/OldRes': { name: 'Old Resource', routes: [{ text: 'Drops on Earth' }] },
  }, null, 2) + '\n')
  write(path.join(appDir, AUDIT_OUT_REL), '{"old":true}\n')
  write(path.join(appDir, SKIPPED_REL), 'old skipped\n')
}

function makeFakeItemRouteCommands(root, appDir, { sameBytes = false, failStep = -1 } = {}) {
  const newT38 = JSON.stringify({ source: 'new', results: [{ name: 'Arcane A' }, { name: 'Arcane B' }] }, null, 2) + '\n'
  const newRes = JSON.stringify({
    '/Item/OldRes': { name: 'Old Resource', routes: [{ text: 'Drops on Mars' }] },
    '/Item/NewRes': { name: 'New Resource', routes: [{ text: 'Drops on Venus' }] },
  }, null, 2) + '\n'
  const newCos = JSON.stringify({
    '/Item/Cos1': { name: 'Cosmetic One', routes: [{ text: 'Old cosmetic route' }] },
  }, null, 2) + '\n'
  const newOth = JSON.stringify({}, null, 2) + '\n'
  const newAll = JSON.stringify({
    '/Item/OldRes': { name: 'Old Resource', routes: [{ text: 'Drops on Mars' }] },
    '/Item/NewRes': { name: 'New Resource', routes: [{ text: 'Drops on Venus' }] },
  }, null, 2) + '\n'

  const cmds = [
    {
      name: 'Arcane baseline comparison',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', sameBytes ? 'process.exit(0)' : `require('fs').writeFileSync(${JSON.stringify(T38_REL)}, ${JSON.stringify(newT38)})`],
    },
    {
      name: 'app routes list',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', `require('fs').writeFileSync(${JSON.stringify(AUDIT_OUT_REL)}, '{"new":true}\\n')`],
    },
    {
      name: 'item route audit',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', `require('fs').writeFileSync('scripts/wiki-audit/out/audit-report.json', '{}')`],
    },
    {
      name: 'build verified item routes',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', sameBytes
        ? `require('fs').writeFileSync(${JSON.stringify(SKIPPED_REL)}, 'new skipped\\n')`
        : `const fs=require('fs');fs.writeFileSync(${JSON.stringify(ROUTE_RES_REL)},${JSON.stringify(newRes)});fs.writeFileSync(${JSON.stringify(ROUTE_COS_REL)},${JSON.stringify(newCos)});fs.writeFileSync(${JSON.stringify(ROUTE_OTH_REL)},${JSON.stringify(newOth)});fs.writeFileSync(${JSON.stringify(SKIPPED_REL)},'new skipped\\n')`],
    },
    {
      name: 'verify item routes against saved wiki',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', `console.log('quote not found: A');console.log('quote not found: B');`],
    },
    {
      name: 'merge verified item routes',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', sameBytes ? 'process.exit(0)' : `require('fs').writeFileSync(${JSON.stringify(ROUTE_ALL_REL)}, ${JSON.stringify(newAll)})`],
    },
  ]
  if (failStep >= 0) {
    cmds[failStep] = {
      name: cmds[failStep].name,
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', "console.error('boom');process.exit(2)"],
    }
  }
  return cmds
}

test('13. item routes: logs plain-English changes, omits quote-not-found spam, restores side files, updates appFilesChanged', async () => {
  const { root, appDir } = await setup()
  itemRouteSetup(appDir)
  const beforeOut = snapshot(path.join(appDir, 'scripts', 'wiki-audit', 'out'))
  const beforeSkipped = fs.readFileSync(path.join(appDir, SKIPPED_REL))

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: makeFakeItemRouteCommands(root, appDir),
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true, result.reason)
  assert.equal(result.swapped, true)
  assert.ok(result.appFilesChanged.includes(ROUTE_RES_REL))
  assert.ok(result.appFilesChanged.includes(ROUTE_OTH_REL))
  assert.ok(result.appFilesChanged.includes(ROUTE_ALL_REL))
  assert.ok(result.appFilesChanged.includes(T38_REL))
  assert.ok(!result.appFilesChanged.includes(ROUTE_COS_REL), 'unchanged cosmetics file should not be listed')
  assertSameTree(beforeOut, snapshot(path.join(appDir, 'scripts', 'wiki-audit', 'out')), 'scripts/wiki-audit/out')
  assert.equal(Buffer.compare(fs.readFileSync(path.join(appDir, SKIPPED_REL)), beforeSkipped), 0)

  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /Item routes: 1 items added, 0 items lost, 1 items with changed routes/)
  assert.match(logText, /New item route: New Resource: Drops on Venus/)
  assert.match(logText, /Changed item route: Old Resource: Drops on Mars/)
  assert.match(logText, /Item routes: kept 1 routes the wiki no longer gives/)
  assert.match(logText, /Kept item route: Other One: Old other route/)
  const othAfter = JSON.parse(fs.readFileSync(path.join(appDir, ROUTE_OTH_REL), 'utf8'))
  assert.ok('/Item/Oth1' in othAfter, 'lost route in other.json should be kept')
  assert.match(logText, /Arcane baseline: 1 entries before, 2 after/)
  assert.match(logText, /2 quote not found/)
  assert.doesNotMatch(logText, /quote not found: A/)
  assert.ok(fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home', 'backup', 'item-routes', ROUTE_RES_REL)))
})

test('14. item routes: failing step restores every item-route file and old wiki byte for byte', async () => {
  const { root, appDir } = await setup()
  itemRouteSetup(appDir)
  const beforeStore = snapshot(path.join(root, 'wiki_store'))
  const beforeModules = snapshot(path.join(root, 'wiki_xml_export', 'module-json'))
  const beforeApp = snapshot(appDir)

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: makeFakeItemRouteCommands(root, appDir, { failStep: 4 }),
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.refused, true)
  assert.equal(result.swapped, false)
  assertSameTree(beforeStore, snapshot(path.join(root, 'wiki_store')), 'wiki_store')
  assertSameTree(beforeModules, snapshot(path.join(root, 'wiki_xml_export', 'module-json')), 'module-json')
  assertSameTree(beforeApp, snapshot(appDir), 'appDir')
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /verify item routes against saved wiki/)
})

test('15. item routes: failing check after chain restores every item-route file byte for byte', async () => {
  const { root, appDir } = await setup()
  itemRouteSetup(appDir)
  const beforeApp = snapshot(appDir)

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: makeFakeItemRouteCommands(root, appDir),
    checkCommands: [passOnOldContent(root)],
  })

  assert.equal(result.refused, true)
  assert.equal(result.swapped, false)
  assertSameTree(beforeApp, snapshot(appDir), 'appDir')
})

test('16. item routes: --dry runs no chain command and touches nothing', async () => {
  const { root, appDir } = await setup()
  itemRouteSetup(appDir)
  const beforeApp = snapshot(appDir)
  const markerFile = path.join(appDir, 'chain-ran.txt')

  const result = await runUpdate({
    root, appDir, dry: true,
    fetchCommand: fakeFetch(root, 'process.exit(0)'),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [{
      name: 'should not run',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', `require('fs').writeFileSync(${JSON.stringify(markerFile)}, 'ran')`],
    }],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true)
  assert.equal(fs.existsSync(markerFile), false)
  assertSameTree(beforeApp, snapshot(appDir), 'appDir')
})

test('17. item routes: crash recovery restores item-route files from backup/item-routes', async () => {
  const { root, appDir } = await setup()
  itemRouteSetup(appDir)
  const beforeRes = fs.readFileSync(path.join(appDir, ROUTE_RES_REL))
  const backupDir = path.join(root, 'wiki_xml_export', 'update-home', 'backup')
  write(path.join(backupDir, 'wiki_store', 'pages.jsonl'), OLD_PAGES)
  write(path.join(backupDir, 'wiki_store', 'redirects.json'), '{}\n')
  write(path.join(backupDir, 'item-routes', ROUTE_RES_REL), beforeRes)
  write(path.join(backupDir, 'IN-PROGRESS'), JSON.stringify({ startedAt: '2026-12-01T00:00:00Z' }))
  // Simulate corrupted live file left by interrupted run.
  write(path.join(appDir, ROUTE_RES_REL), '{"corrupted":true}\n')

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: OLD_PAGES, betaJson: fs.readFileSync(path.join(root, 'wiki_xml_export', 'module-json', 'Module_Beta_data.json'), 'utf8') }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(appDir, ROUTE_RES_REL)), beforeRes), 0)
})

test('18. item routes: idempotent chain reports no item-route changes and keeps no extra backup', async () => {
  const { root, appDir } = await setup()
  itemRouteSetup(appDir)

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: makeFakeItemRouteCommands(root, appDir, { sameBytes: true }),
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true, result.reason)
  assert.ok(!result.appFilesChanged.includes(ROUTE_RES_REL))
  assert.ok(!result.appFilesChanged.includes(T38_REL))
  assert.equal(fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home', 'backup', 'item-routes')), false)
})

function localDateOf(date) {
  const pad2 = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

const THIRD_PAGES = [
  { title: 'Page A', ns: 0, timestamp: '2026-12-02T00:00:00Z', wikitext: 'third A text' },
  { title: 'Page C', ns: 0, timestamp: '2026-12-02T00:00:00Z', wikitext: 'added C text' },
  { title: 'Module:Alpha/data', ns: 828, timestamp: '2026-12-02T00:00:00Z', wikitext: 'return {1,2}' },
  { title: 'Module:Beta/data', ns: 828, timestamp: '2026-12-02T00:00:00Z', wikitext: 'return {3,6}' },
].map(page => `${JSON.stringify(page)}\n`).join('')

const BETA_THIRD = JSON.stringify({
  _attribution: { source: 'Warframe Wiki', converted_at: '2026-12-02T00:00:00Z' },
  items: [{ name: 'ThirdBeta' }],
}, null, 2)

test('19. backup history: after two updates first backup is in backup-history/<date> and new backup is in backup', async () => {
  const { root, appDir } = await setup()
  const updateHome = path.join(root, 'wiki_xml_export', 'update-home')

  const first = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(first.ok, true, first.reason)

  const backupMtime = fs.statSync(path.join(updateHome, 'backup', 'wiki_store')).mtime
  const expectedDate = localDateOf(backupMtime)

  const second = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: THIRD_PAGES, betaJson: BETA_THIRD, bundledTs: '2026-12-02T00:00:00.000Z' }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(second.ok, true, second.reason)

  const historyPages = path.join(updateHome, 'backup-history', expectedDate, 'wiki_store', 'pages.jsonl')
  const currentBackupPages = path.join(updateHome, 'backup', 'wiki_store', 'pages.jsonl')
  assert.equal(fs.existsSync(historyPages), true, 'first backup should be in backup-history/<date>')
  assert.equal(fs.readFileSync(historyPages, 'utf8'), OLD_PAGES)
  assert.equal(fs.readFileSync(currentBackupPages, 'utf8'), NEW_PAGES)

  const logText = fs.readFileSync(second.logFile, 'utf8')
  assert.match(logText, new RegExp(`Kept the previous backup in the 7-day history as ${expectedDate}\\.`))
  assert.match(logText, /last 7 days/i)
})

test('20. backup history: prunes 9 dated folders to 7 newest and leaves non-date folder alone', async () => {
  const { root, appDir } = await setup()
  const updateHome = path.join(root, 'wiki_xml_export', 'update-home')
  const historyDir = path.join(updateHome, 'backup-history')

  const first = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(first.ok, true, first.reason)

  // Set backup mtime to 2026-11-28 so with 2026-11-20..2026-11-28 there are 9 dated folders total.
  const nov28 = new Date(2026, 10, 28, 12, 0, 0)
  fs.utimesSync(path.join(updateHome, 'backup', 'wiki_store'), nov28, nov28)
  for (let day = 20; day <= 28; day++) {
    write(path.join(historyDir, `2026-11-${day}`, 'marker.txt'), `day ${day}`)
  }
  write(path.join(historyDir, 'keep-me', 'note.txt'), 'do not delete')

  const second = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: THIRD_PAGES, betaJson: BETA_THIRD, bundledTs: '2026-12-02T00:00:00.000Z' }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(second.ok, true, second.reason)

  const entries = fs.readdirSync(historyDir).sort()
  assert.deepEqual(entries, [
    '2026-11-22',
    '2026-11-23',
    '2026-11-24',
    '2026-11-25',
    '2026-11-26',
    '2026-11-27',
    '2026-11-28',
    'keep-me',
  ])
  assert.equal(fs.readFileSync(path.join(historyDir, 'keep-me', 'note.txt'), 'utf8'), 'do not delete')
  const logText = fs.readFileSync(second.logFile, 'utf8')
  assert.match(logText, /Removed 2 backup\(s\) older than 7 days\./)
})

test('21. backup history: two updates on the same day keep one folder holding the later backup', async () => {
  const { root, appDir } = await setup()
  const updateHome = path.join(root, 'wiki_xml_export', 'update-home')

  const first = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(first.ok, true, first.reason)

  const second = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: THIRD_PAGES, betaJson: BETA_THIRD, bundledTs: '2026-12-02T00:00:00.000Z' }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(second.ok, true, second.reason)

  const fourthPages = THIRD_PAGES.replace('third A text', 'fourth A text')
  const betaFourth = BETA_THIRD.replace('ThirdBeta', 'FourthBeta')
  const third = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: fourthPages, betaJson: betaFourth, bundledTs: '2026-12-03T00:00:00.000Z' }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(third.ok, true, third.reason)

  const historyDir = path.join(updateHome, 'backup-history')
  const folders = fs.readdirSync(historyDir)
  assert.equal(folders.length, 1)
  assert.equal(fs.readFileSync(path.join(historyDir, folders[0], 'wiki_store', 'pages.jsonl'), 'utf8'), NEW_PAGES)
})

test('22. backup history: archive failure does not stop the update and logs the reason', async () => {
  const { root, appDir } = await setup()
  const updateHome = path.join(root, 'wiki_xml_export', 'update-home')

  const first = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(first.ok, true, first.reason)

  // Make backup-history a plain file so archiving fails.
  write(path.join(updateHome, 'backup-history'), 'not a directory')

  const second = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: THIRD_PAGES, betaJson: BETA_THIRD, bundledTs: '2026-12-02T00:00:00.000Z' }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(second.ok, true, second.reason)
  assert.equal(second.swapped, true)
  const logText = fs.readFileSync(second.logFile, 'utf8')
  assert.match(logText, /Could not keep the older backup copy:/)
})

test('23. backup history: --dry creates nothing in backup-history', async () => {
  const { root, appDir } = await setup()
  const updateHome = path.join(root, 'wiki_xml_export', 'update-home')
  write(path.join(updateHome, 'backup', 'wiki_store', 'pages.jsonl'), OLD_PAGES)

  const res = await runUpdate({
    root, appDir, dry: true,
    fetchCommand: fakeFetch(root, 'process.exit(0)'),
    buildCommands: makeFakeBuilds(root),
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(res.ok, true)
  assert.equal(fs.existsSync(path.join(updateHome, 'backup-history')), false)
})

// Blueprint and research files: rebuilt by the first item-route step (TASK-162-7).
const BLUEPRINTS_REL = 'src-tauri/data/assets/data/wiki-blueprints-acquisition.json'
const RESEARCH_REL = 'src-tauri/data/assets/data/wiki-research-acquisition.json'

test('24. blueprint and research files: default step is first, a changed file is listed as changed and restored on a later failure', async () => {
  const cmds = defaultItemRouteCommands('/fake/root', '/fake/app')
  assert.equal(cmds[0].name, 'rebuild blueprint and research files')
  assert.equal(cmds[0].cmd, 'node')
  assert.deepEqual(cmds[0].args, ['scripts/build-wiki-blueprints-research.mjs'])
  assert.equal(cmds[0].cwd, '/fake/app')
  assert.deepEqual(cmds[0].env, { WIKI_ROOT: '/fake/root' })
  assert.equal(cmds[0].timeoutMs, cmds[1].timeoutMs)

  const { root, appDir } = await setup()
  const oldBlueprints = JSON.stringify({ OldEntry: { name: 'Old Blueprint' } }, null, 2) + '\n'
  write(path.join(appDir, BLUEPRINTS_REL), oldBlueprints)
  write(path.join(appDir, RESEARCH_REL), JSON.stringify({ OldEntry: { lab: null } }, null, 2) + '\n')

  const newBlueprints = JSON.stringify({ 'Acceltra Prime': { name: 'Acceltra Prime Blueprint' } }, null, 2) + '\n'
  const rebuildStep = (exitCode, body) => ({
    name: 'rebuild blueprint and research files',
    cmd: process.execPath,
    cwd: appDir,
    args: ['-e', exitCode === 0
      ? `require('fs').writeFileSync(${JSON.stringify(BLUEPRINTS_REL)}, ${JSON.stringify(newBlueprints)})`
      : body || 'process.exit(3)'],
  })

  // A changed blueprints file is listed in appFilesChanged and its new content stays live.
  const okResult = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [rebuildStep(0)],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(okResult.ok, true, okResult.reason)
  assert.ok(okResult.appFilesChanged.includes(BLUEPRINTS_REL), 'changed blueprints file not listed as changed')
  assert.ok(fs.readFileSync(path.join(appDir, BLUEPRINTS_REL), 'utf8').includes('Acceltra Prime'))
  assert.ok(fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home', 'backup', 'item-routes', BLUEPRINTS_REL)))

  // A LATER step failing puts the old blueprints file back byte for byte.
  const beforeBlueprints = fs.readFileSync(path.join(appDir, BLUEPRINTS_REL))
  const failResult = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: THIRD_PAGES, betaJson: BETA_THIRD, bundledTs: '2026-12-02T00:00:00.000Z' }),
    itemRouteCommands: [rebuildStep(0), { name: 'later failing step', cmd: process.execPath, cwd: appDir, args: ['-e', 'process.exit(3)'] }],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(failResult.refused, true)
  assert.equal(failResult.swapped, false)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(appDir, BLUEPRINTS_REL)), beforeBlueprints), 0,
    'blueprints file was not restored after the later step failed')
})

// Re-read waiting list (TASK-162-8).
const VERIFIED_ALL_REL = path.join('src-tauri', 'data', 'assets', 'data', 'wiki-verified-all-acquisitions.json')
const MASTER_ACQ_REL = path.join('src-tauri', 'data', 'assets', 'data', 'wiki-master-acquisitions.json')

function pagesWith(extraPages) {
  return [
    { title: 'Page A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'new A text' },
    { title: 'Page C', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'added C text' },
    { title: 'Module:Alpha/data', ns: 828, timestamp: '2026-12-01T00:00:00Z', wikitext: 'return {1,2}' },
    { title: 'Module:Beta/data', ns: 828, timestamp: '2026-12-01T00:00:00Z', wikitext: 'return {3,5}' },
    ...extraPages,
  ].map(page => `${JSON.stringify(page)}\n`).join('')
}

test('25. reread list: changed page matching verified-all key is added with today dates and 1 new in log', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, VERIFIED_ALL_REL), JSON.stringify({ 'abating link': { text: 'Syndicates' } }, null, 2))
  const pages = pagesWith([{ title: 'Abating Link', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'updated' }])

  const result = await runUpdate({
    root, appDir,
    now: () => new Date(2026, 11, 3, 10, 0, 0),
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true, result.reason)
  assert.deepEqual(result.rereadNew, ['Abating Link'])
  assert.equal(result.rereadWaiting, 1)

  const listPath = path.join(root, 'wiki_xml_export', 'update-home', 'reread-list.json')
  assert.equal(fs.existsSync(listPath), true)
  const listData = JSON.parse(fs.readFileSync(listPath, 'utf8'))
  assert.deepEqual(listData.items, [{
    title: 'Abating Link',
    files: ['verified-all'],
    firstSeen: '2026-12-03',
    lastChanged: '2026-12-03',
  }])
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /Items to re-read: 1 new, 0 changed again, 1 waiting in total\./)
  assert.match(logText, /New items to re-read: Abating Link/)
})

test('26. reread list: key present in both files gets files with both names', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, VERIFIED_ALL_REL), JSON.stringify({ ash: { text: 'a' } }))
  write(path.join(appDir, MASTER_ACQ_REL), JSON.stringify({ ash: { text: 'b' } }))
  const pages = pagesWith([{ title: 'Ash', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'updated ash' }])

  const result = await runUpdate({
    root, appDir,
    now: () => new Date(2026, 11, 3, 10, 0, 0),
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true, result.reason)
  const listData = JSON.parse(fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'reread-list.json'), 'utf8'))
  assert.deepEqual(listData.items, [{
    title: 'Ash',
    files: ['verified-all', 'master'],
    firstSeen: '2026-12-03',
    lastChanged: '2026-12-03',
  }])
})

test('27. reread list: changed page matching no key adds nothing and file is not created', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, VERIFIED_ALL_REL), JSON.stringify({ 'abating link': { text: 'Syndicates' } }))

  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true, result.reason)
  assert.deepEqual(result.rereadNew, [])
  assert.equal(result.rereadWaiting, 0)
  const listPath = path.join(root, 'wiki_xml_export', 'update-home', 'reread-list.json')
  assert.equal(fs.existsSync(listPath), false)
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /Items to re-read: none new \(0 waiting in total\)\./)
})

test('28. reread list: second update with same page keeps firstSeen, updates lastChanged, no duplicate', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, VERIFIED_ALL_REL), JSON.stringify({ 'abating link': { text: 'Syndicates' } }))
  const pages1 = pagesWith([{ title: 'Abating Link', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'v1' }])
  const pages2 = pagesWith([{ title: 'Abating Link', ns: 0, timestamp: '2026-12-04T00:00:00Z', wikitext: 'v2' }])

  const first = await runUpdate({
    root, appDir,
    now: () => new Date(2026, 11, 3, 10, 0, 0),
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: pages1 }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(first.ok, true, first.reason)

  const second = await runUpdate({
    root, appDir,
    now: () => new Date(2026, 11, 4, 10, 0, 0),
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: pages2, betaJson: BETA_THIRD, bundledTs: '2026-12-04T00:00:00.000Z' }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(second.ok, true, second.reason)
  assert.deepEqual(second.rereadNew, [])
  assert.equal(second.rereadWaiting, 1)

  const listData = JSON.parse(fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'reread-list.json'), 'utf8'))
  assert.deepEqual(listData.items, [{
    title: 'Abating Link',
    files: ['verified-all'],
    firstSeen: '2026-12-03',
    lastChanged: '2026-12-04',
  }])
  const logText = fs.readFileSync(second.logFile, 'utf8')
  assert.match(logText, /Items to re-read: 0 new, 1 changed again, 1 waiting in total\./)
})

test('29. reread list: refused (shrunk wiki) and rolled-back updates leave list file unchanged or absent', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, VERIFIED_ALL_REL), JSON.stringify({ 'abating link': { text: 'Syndicates' } }))
  const listPath = path.join(root, 'wiki_xml_export', 'update-home', 'reread-list.json')

  const shrunk = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: `${JSON.stringify({ title: 'Abating Link', ns: 0, wikitext: 'only' })}\n` }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(shrunk.refused, true)
  assert.equal(fs.existsSync(listPath), false)

  write(listPath, JSON.stringify({ items: [{ title: 'Keep Me', files: ['master'], firstSeen: '2026-12-01', lastChanged: '2026-12-01' }] }, null, 2) + '\n')
  const beforeBytes = fs.readFileSync(listPath)
  const pages = pagesWith([{ title: 'Abating Link', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'updated' }])
  const rolledBack = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages }),
    itemRouteCommands: [],
    checkCommands: [passOnOldContent(root)],
  })
  assert.equal(rolledBack.refused, true)
  assert.equal(Buffer.compare(fs.readFileSync(listPath), beforeBytes), 0)
})

test('30. reread list: --dry creates nothing', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, VERIFIED_ALL_REL), JSON.stringify({ 'abating link': { text: 'Syndicates' } }))
  const res = await runUpdate({
    root, appDir, dry: true,
    fetchCommand: fakeFetch(root, 'process.exit(0)'),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(res.ok, true)
  assert.equal(fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home', 'reread-list.json')), false)
})

test('31. reread list: unreadable list file or invalid JSON data file does not stop update and log says so', async () => {
  const { root, appDir } = await setup()
  write(path.join(appDir, VERIFIED_ALL_REL), '{not valid json')
  write(path.join(appDir, MASTER_ACQ_REL), JSON.stringify({ ash: { text: 'ok' } }))
  const listPath = path.join(root, 'wiki_xml_export', 'update-home', 'reread-list.json')
  write(listPath, 'corrupt json{{{')
  const pages = pagesWith([{ title: 'Ash', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'updated ash' }])

  const result = await runUpdate({
    root, appDir,
    now: () => new Date(2026, 11, 3, 10, 0, 0),
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages }),
    itemRouteCommands: [],
    checkCommands: [alwaysPass(root)],
  })

  assert.equal(result.ok, true, result.reason)
  assert.equal(result.swapped, true)
  assert.deepEqual(result.rereadNew, ['Ash'])
  assert.equal(result.rereadWaiting, 1)
  const logText = fs.readFileSync(result.logFile, 'utf8')
  assert.match(logText, /Could not read item details/)
  assert.match(logText, /Could not read the existing re-read list/)
})

// Sigils file: rebuilt by the step right after the blueprints step (TASK-162-9).
const SIGILS_REL = 'src-tauri/data/assets/data/wiki-sigils-acquisition.json'

test('32. sigils file: step follows the blueprints step, a changed file is listed as changed and restored on a later failure', async () => {
  const cmds = defaultItemRouteCommands('/fake/root', '/fake/app')
  const bpIndex = cmds.findIndex(c => c.name === 'rebuild blueprint and research files')
  const sigilsStepDef = cmds[bpIndex + 1]
  assert.equal(sigilsStepDef.name, 'rebuild sigils file')
  assert.equal(sigilsStepDef.cmd, 'node')
  assert.deepEqual(sigilsStepDef.args, ['scripts/build-wiki-sigils.mjs'])
  assert.equal(sigilsStepDef.cwd, '/fake/app')
  assert.deepEqual(sigilsStepDef.env, { WIKI_ROOT: '/fake/root' })
  assert.equal(sigilsStepDef.timeoutMs, cmds[bpIndex].timeoutMs)

  const { root, appDir } = await setup()
  const oldSigils = JSON.stringify({ 'Winter Solstice Sigil': 'Community Event Sigils' }, null, 2) + '\n'
  const newSigils = JSON.stringify({
    'Winter Solstice Sigil': 'Community Event Sigils',
    'Alad V Sigil': 'Enemy Drop Sigils',
  }, null, 2) + '\n'
  write(path.join(appDir, SIGILS_REL), oldSigils)
  const sigilsStep = ok => ({
    name: 'rebuild sigils file',
    cmd: process.execPath,
    cwd: appDir,
    args: ['-e', ok
      ? `require('fs').writeFileSync(${JSON.stringify(SIGILS_REL)}, ${JSON.stringify(newSigils)})`
      : 'process.exit(3)'],
  })

  // A changed sigils file is listed in appFilesChanged and its new content stays live.
  const okRun = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [sigilsStep(true)],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(okRun.ok, true, okRun.reason)
  assert.ok(okRun.appFilesChanged.includes(SIGILS_REL), 'changed sigils file not listed as changed')
  assert.ok(fs.readFileSync(path.join(appDir, SIGILS_REL), 'utf8').includes('Alad V Sigil'))
  assert.ok(fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home', 'backup', 'item-routes', SIGILS_REL)))

  // A LATER step failing puts the old sigils file back byte for byte.
  const beforeSigils = fs.readFileSync(path.join(appDir, SIGILS_REL))
  const failRun = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root, { pages: THIRD_PAGES, betaJson: BETA_THIRD, bundledTs: '2026-12-02T00:00:00.000Z' }),
    itemRouteCommands: [sigilsStep(true), { name: 'later failing step', cmd: process.execPath, cwd: appDir, args: ['-e', 'process.exit(3)'] }],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(failRun.refused, true)
  assert.equal(failRun.swapped, false)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(appDir, SIGILS_REL)), beforeSigils), 0,
    'sigils file was not restored after the later step failed')
})

test('33. rebuild steps: their summary lines appear in the update log', async () => {
  const { root, appDir } = await setup()
  const run = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [{
      name: 'rebuild sigils file',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', "console.log('Sigils: 305 total, 22 added.'); console.log('Left out (no category on the wiki): Primate, Snake')"],
    }],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(run.ok, true, run.reason)
  const logText = fs.readFileSync(run.logFile, 'utf8')
  assert.match(logText, /Sigils: 305 total, 22 added\./)
  assert.match(logText, /Left out \(no category on the wiki\): Primate, Snake/)
})

// Hidden items check: step right after the sigils step (TASK-153).
test('34. check hidden items: step follows the sigils step and its report lines reach the log', async () => {
  const cmds = defaultItemRouteCommands('/fake/root', '/fake/app')
  const sigilsIndex = cmds.findIndex(c => c.name === 'rebuild sigils file')
  const stepDef = cmds[sigilsIndex + 1]
  assert.equal(stepDef.name, 'check hidden items')
  assert.equal(stepDef.cmd, 'node')
  assert.deepEqual(stepDef.args, ['scripts/check-hidden-items.mjs'])
  assert.equal(stepDef.cwd, '/fake/app')
  assert.deepEqual(stepDef.env, { WIKI_ROOT: '/fake/root' })
  assert.equal(stepDef.timeoutMs, cmds[sigilsIndex].timeoutMs)

  const { root, appDir } = await setup()
  const run = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [{
      name: 'check hidden items',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', "console.log('Hidden items: 12 checked, 1 possibly released.'); console.log('Possibly released: Eskhatos Pauldrons (/Lotus/X), wiki page \"Eskhatos Pauldrons\"')"],
    }],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(run.ok, true, run.reason)
  const logText = fs.readFileSync(run.logFile, 'utf8')
  assert.match(logText, /Hidden items: 12 checked, 1 possibly released\./)
  assert.match(logText, /Possibly released: Eskhatos Pauldrons/)
})

test('35. check hidden items: a failing check step does not stop the update', async () => {
  const { root, appDir } = await setup()
  const realStep = defaultItemRouteCommands(root, appDir).find(c => c.name === 'check hidden items')
  const failingStep = { ...realStep, args: ['-e', 'process.exit(1)'] }
  const result = await runUpdate({
    root, appDir,
    fetchCommand: fakeFetch(root),
    buildCommands: makeFakeBuilds(root),
    itemRouteCommands: [failingStep],
    checkCommands: [alwaysPass(root)],
  })
  assert.equal(result.ok, true, result.reason)
  assert.equal(result.swapped, true)
  assert.match(fs.readFileSync(result.logFile, 'utf8'), /The item-route step "check hidden items" FAILED/)
})

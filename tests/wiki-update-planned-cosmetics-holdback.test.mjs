import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { runUpdate } from '../scripts/wiki-update.mjs'

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function makeBundled(dir, modulesObj, generatedAt = '2026-12-01T00:00:00.000Z') {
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

async function setupFakeWiki() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-cosmetic-guard-root-'))
  const appDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-cosmetic-guard-app-'))
  const alphaOld = JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-12-01T00:00:00Z' },
    items: [{ name: 'A' }],
  }, null, 2)
  const oldPages = [{ title: 'A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'old text' }]
  const newPages = [{ title: 'A', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'new text' }]

  write(path.join(root, 'wiki_store', 'pages.jsonl'), oldPages.map(p => JSON.stringify(p)).join('\n') + '\n')
  write(path.join(root, 'wiki_store', 'redirects.json'), '{}\n')
  write(path.join(root, 'wiki_xml_export', 'module-json', 'Module_Alpha_data.json'), alphaOld)
  makeBundled(path.join(appDir, 'src-tauri', 'data', 'assets', 'wiki-store'), {
    'Module_Alpha_data.json.gz': alphaOld,
  }, '2026-12-01T00:00:00.000Z')

  const workDir = path.join(root, 'wiki_xml_export', 'update-home', 'work')
  const newPagesText = newPages.map(p => JSON.stringify(p)).join('\n') + '\n'
  const buildCommands = [
    {
      name: 'rebuild store',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', `
        const fs = require('fs'), path = require('path');
        const dir = ${JSON.stringify(path.join(workDir, 'wiki_store'))};
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'pages.jsonl'), ${JSON.stringify(newPagesText)});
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
        fs.writeFileSync(path.join(dir, 'Module_Alpha_data.json'), ${JSON.stringify(alphaOld)});
      `],
    },
    {
      name: 'rebuild bundled store',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', `
        const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
        const outDir = ${JSON.stringify(path.join(workDir, 'bundled-raw'))};
        const modDir = path.join(outDir, 'modules');
        fs.mkdirSync(modDir, { recursive: true });
        const gz = zlib.gzipSync(Buffer.from(${JSON.stringify(alphaOld)}, 'utf8'), { level: 6 });
        fs.writeFileSync(path.join(modDir, 'Module_Alpha_data.json.gz'), gz);
        const sha = crypto.createHash('sha256').update(gz).digest('hex');
        const idx = { formatVersion: 1, snapshotDate: '2026-12-01', generatedAt: '2026-12-01T00:00:00.000Z', modules: [{ title: 'Module:Alpha_data', file: 'Module_Alpha_data.json.gz', kind: 'json', encoding: 'gzip', bytes: gz.length, sha256: sha, revid: null, timestamp: '2026-12-01T00:00:00.000Z' }] };
        fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(idx, null, 2) + '\\n');
      `],
    },
  ]

  const fetchCommand = {
    name: 'fetch',
    cmd: process.execPath,
    cwd: root,
    args: ['-e', 'process.exit(0)'],
  }

  return { root, appDir, fetchCommand, buildCommands }
}

function makeRoutesObj(count, { prefix = 'Item', archive = 'wiki_store', start = 0 } = {}) {
  const obj = {}
  for (let i = start; i < start + count; i++) {
    obj[`/Lotus/Test/${prefix}${i}`] = {
      name: `${prefix} ${i}`,
      routes: [{ kind: 'drop', text: `Drop ${i}`, place: 'Mars', source: { archive, page: `Page ${i}`, quote: `Drop ${i}` } }],
    }
  }
  return obj
}

async function runItemRouteScenario({ beforeFiles, afterFiles }) {
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki()
  const dataDir = path.join(appDir, 'src-tauri', 'data', 'assets', 'data')
  for (const [name, obj] of Object.entries(beforeFiles)) {
    write(path.join(dataDir, name), JSON.stringify(obj, null, 2) + '\n')
  }
  const afterWrites = Object.entries(afterFiles).map(([name, obj]) => {
    const file = path.join(dataDir, name)
    const text = JSON.stringify(obj, null, 2) + '\n'
    return `require('fs').writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(text)});`
  }).join('\n')

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [{
      name: 'rebuild verified routes',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', afterWrites],
    }],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  return {
    res,
    dataDir,
    logText: fs.readFileSync(res.logFile, 'utf8'),
    statusText: fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8'),
  }
}

test('30 lost routes in one file: all 30 kept, update applied, log and STATUS.txt report count and up to 10 names', async () => {
  const beforeResources = makeRoutesObj(30, { prefix: 'Resource', archive: 'wiki_store' })
  const { res, dataDir, logText, statusText } = await runItemRouteScenario({
    beforeFiles: {
      'verified-routes.resources.json': beforeResources,
      'verified-routes.cosmetics.json': {},
      'verified-routes.other.json': {},
      'verified-routes.hand-added.json': {},
      'verified-routes.json': beforeResources,
    },
    afterFiles: {
      'verified-routes.resources.json': {},
      'verified-routes.json': {},
    },
  })

  assert.equal(res.ok, true)
  assert.equal(res.refused, false)
  assert.doesNotMatch(logText, /held back:/)
  assert.doesNotMatch(statusText, /held back:/)

  const afterResources = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.resources.json'), 'utf8'))
  const afterMerged = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.json'), 'utf8'))
  assert.equal(Object.keys(afterResources).length, 30)
  assert.equal(Object.keys(afterMerged).length, 30)

  assert.match(logText, /Item routes: kept 30 routes the wiki no longer gives/)
  const keptLines = logText.split(/\r?\n/).filter(l => l.includes('Kept item route:'))
  assert.equal(keptLines.length, 10)
  assert.match(statusText, /kept 30 item routes/)
})

test('one lost route in each of the 4 group files plus changed and added routes: all lost kept, changed updated, new added', async () => {
  const resLost = makeRoutesObj(1, { prefix: 'LostRes', archive: 'wiki_store' })
  const cosLost = makeRoutesObj(1, { prefix: 'LostCos', archive: 'wiki_store' })
  const othLost = makeRoutesObj(1, { prefix: 'LostOth', archive: 'wiki_store' })
  const handLost = makeRoutesObj(1, { prefix: 'LostHand', archive: 'wiki_store' })
  const changedBefore = {
    '/Lotus/Test/ChangedItem': { name: 'Changed Item', routes: [{ kind: 'drop', text: 'Old route text' }] },
  }
  const changedAfter = {
    '/Lotus/Test/ChangedItem': { name: 'Changed Item', routes: [{ kind: 'drop', text: 'New route text' }] },
  }
  const addedAfter = {
    '/Lotus/Test/AddedItem': { name: 'Added Item', routes: [{ kind: 'drop', text: 'Brand new route' }] },
  }

  const { res, dataDir, logText, statusText } = await runItemRouteScenario({
    beforeFiles: {
      'verified-routes.resources.json': { ...resLost, ...changedBefore },
      'verified-routes.cosmetics.json': cosLost,
      'verified-routes.other.json': othLost,
      'verified-routes.hand-added.json': handLost,
      'verified-routes.json': { ...resLost, ...cosLost, ...othLost, ...handLost, ...changedBefore },
    },
    afterFiles: {
      'verified-routes.resources.json': { ...changedAfter, ...addedAfter },
      'verified-routes.cosmetics.json': {},
      'verified-routes.other.json': {},
      'verified-routes.hand-added.json': {},
      'verified-routes.json': { ...changedAfter, ...addedAfter },
    },
  })

  assert.equal(res.ok, true)
  const afterRes = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.resources.json'), 'utf8'))
  const afterCos = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.cosmetics.json'), 'utf8'))
  const afterOth = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.other.json'), 'utf8'))
  const afterHand = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.hand-added.json'), 'utf8'))
  const afterMerged = JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-routes.json'), 'utf8'))

  assert.ok('/Lotus/Test/LostRes0' in afterRes)
  assert.ok('/Lotus/Test/LostCos0' in afterCos)
  assert.ok('/Lotus/Test/LostOth0' in afterOth)
  assert.ok('/Lotus/Test/LostHand0' in afterHand)
  assert.ok('/Lotus/Test/LostRes0' in afterMerged)
  assert.ok('/Lotus/Test/LostCos0' in afterMerged)
  assert.ok('/Lotus/Test/LostOth0' in afterMerged)
  assert.ok('/Lotus/Test/LostHand0' in afterMerged)

  assert.equal(afterRes['/Lotus/Test/ChangedItem'].routes[0].text, 'New route text')
  assert.equal(afterMerged['/Lotus/Test/ChangedItem'].routes[0].text, 'New route text')
  assert.equal(afterRes['/Lotus/Test/AddedItem'].routes[0].text, 'Brand new route')
  assert.equal(afterMerged['/Lotus/Test/AddedItem'].routes[0].text, 'Brand new route')

  assert.match(logText, /Item routes: kept 4 routes the wiki no longer gives/)
  assert.match(logText, /Kept item route: LostRes 0: Drop 0/)
  assert.match(logText, /Kept item route: LostCos 0: Drop 0/)
  assert.match(logText, /Kept item route: LostOth 0: Drop 0/)
  assert.match(logText, /Kept item route: LostHand 0: Drop 0/)
  assert.match(statusText, /kept 4 item routes/)
})

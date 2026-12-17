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

async function setupFakeWiki({ oldPages, newPages }) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-guard-root-'))
  const appDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-guard-app-'))
  const alphaOld = JSON.stringify({
    _attribution: { source: 'Warframe Wiki', converted_at: '2026-12-01T00:00:00Z' },
    items: [{ name: 'A' }],
  }, null, 2)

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

test('refuses update when too many pages lose over 60 percent of their text', async () => {
  const longText = 'x'.repeat(200)
  const oldPages = Array.from({ length: 20 }, (_, i) => ({
    title: `Page ${i}`,
    ns: 0,
    timestamp: '2026-12-01T00:00:00Z',
    wikitext: longText,
  }))
  const newPages = oldPages.map((p, i) => (
    i < 3
      ? { ...p, timestamp: '2026-12-14T00:00:00Z', wikitext: 'x'.repeat(20) }
      : p
  ))
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
    maxShrunkPages: 2,
    maxShrunkRatio: 0.01,
  })

  assert.equal(res.refused, true)
  assert.equal(res.swapped, false)
  assert.match(res.reason, /Page 0/)
  assert.ok(fs.readFileSync(path.join(root, 'wiki_store', 'pages.jsonl'), 'utf8').includes(longText))
  const statusText = fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8')
  assert.match(statusText, /Result: REFUSED/)
  assert.match(statusText, /Page 0/)
})

test('refuses update when too many pages with text become empty', async () => {
  const oldPages = Array.from({ length: 20 }, (_, i) => ({
    title: `NonEmpty ${i}`,
    ns: 0,
    timestamp: '2026-12-01T00:00:00Z',
    wikitext: 'some real wiki content here',
  }))
  const newPages = oldPages.map((p, i) => (
    i < 6
      ? { ...p, timestamp: '2026-12-14T00:00:00Z', wikitext: '' }
      : p
  ))
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
    maxEmptiedPages: 5,
    maxShrunkPages: 50,
    maxShrunkRatio: 0.5,
  })

  assert.equal(res.refused, true)
  assert.equal(res.swapped, false)
  assert.match(res.reason, /empty/i)
  assert.match(res.reason, /NonEmpty 0/)
  const statusText = fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8')
  assert.match(statusText, /Result: REFUSED/)
})

function makeRoutesObj(count) {
  const obj = {}
  for (let i = 0; i < count; i++) {
    obj[`/Lotus/Test/Item${i}`] = {
      name: `Item ${i}`,
      routes: [{ kind: 'drop', text: `Drop ${i}`, place: 'Mars', source: { archive: 'wiki_store', page: `Page ${i}`, quote: `Drop ${i}` } }],
    }
  }
  return obj
}

test('item-route step keeps all 26 routes the new build no longer gives and still applies the update', async () => {
  const oldPages = [{ title: 'A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'old text' }]
  const newPages = [{ title: 'A', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'new text' }]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })

  const routesFile = path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.resources.json')
  const beforeRoutesText = JSON.stringify(makeRoutesObj(30), null, 2) + '\n'
  const afterRoutesText = JSON.stringify(makeRoutesObj(4), null, 2) + '\n'
  write(routesFile, beforeRoutesText)
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.cosmetics.json'), '{}\n')
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.other.json'), '{}\n')

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [{
      name: 'rebuild verified routes',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', `require('fs').writeFileSync(${JSON.stringify(routesFile)}, ${JSON.stringify(afterRoutesText)});`],
    }],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.ok, true)
  assert.equal(res.refused, false)
  assert.equal(res.swapped, true)
  const keptRoutes = JSON.parse(fs.readFileSync(routesFile, 'utf8'))
  assert.equal(Object.keys(keptRoutes).length, 30, 'all 30 routes stay: the update never deletes a route')
  const logText = fs.readFileSync(res.logFile, 'utf8')
  assert.match(logText, /kept 26 routes the wiki no longer gives/)
  assert.doesNotMatch(logText, /held back/)
  const statusText = fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8')
  assert.match(statusText, /Result: OK/)
})

test('item-route step keeps routes even when only 3 are missing', async () => {
  const oldPages = [{ title: 'A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'old text' }]
  const newPages = [{ title: 'A', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'new text' }]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })

  const routesFile = path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.resources.json')
  const beforeRoutesText = JSON.stringify(makeRoutesObj(10), null, 2) + '\n'
  const afterRoutesText = JSON.stringify(makeRoutesObj(7), null, 2) + '\n'
  write(routesFile, beforeRoutesText)
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.cosmetics.json'), '{}\n')
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.other.json'), '{}\n')

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [{
      name: 'rebuild verified routes',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', `require('fs').writeFileSync(${JSON.stringify(routesFile)}, ${JSON.stringify(afterRoutesText)});`],
    }],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.ok, true)
  assert.equal(res.refused, false)
  assert.equal(res.swapped, true)
  const keptRoutes = JSON.parse(fs.readFileSync(routesFile, 'utf8'))
  assert.equal(Object.keys(keptRoutes).length, 10, 'all 10 routes stay even when only 3 are missing from the new build')
})

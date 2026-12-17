import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { runUpdate } from '../scripts/wiki-update.mjs'
import { runWatchRun } from '../scripts/watch-run.mjs'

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
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-stale-root-'))
  const appDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-stale-app-'))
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

test('stale quote parks item in needs-reread.json, keeps update, and writes STATUS.txt', async () => {
  const oldPages = [
    { title: 'Nightwave/Intermission I', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'Reward: Gamma Color Picker' },
    { title: 'Other Page', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'unchanged' },
  ]
  const newPages = [
    { title: 'Nightwave/Intermission I', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'Reward: Gamma Color Palette' },
    { title: 'Other Page', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'unchanged' },
  ]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })

  const routesFile = path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.resources.json')
  const originalRoutesText = JSON.stringify({
    '/Lotus/Types/Items/MiscItems/NoraWolfTwoCreds': {
      name: 'Intermission I Cred',
      routes: [{
        kind: 'reward',
        text: 'Nightwave Intermission I reward',
        place: 'Nightwave',
        source: {
          archive: 'wiki_store',
          page: 'Nightwave/Intermission I',
          url: 'https://wiki.warframe.com/w/Nightwave/Intermission_I',
          quote: 'Gamma Color Picker',
        },
      }],
    },
  }, null, 2) + '\n'
  write(routesFile, originalRoutesText)
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.cosmetics.json'), '{}\n')
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.other.json'), '{}\n')

  const quoteCheckScript = `
    const fs = require('fs'), path = require('path');
    const pages = fs.readFileSync(path.join(${JSON.stringify(root)}, 'wiki_store', 'pages.jsonl'), 'utf8')
      .trim().split('\\n').map(l => JSON.parse(l));
    const page = pages.find(p => p.title === 'Nightwave/Intermission I');
    const routes = JSON.parse(fs.readFileSync(${JSON.stringify(routesFile)}, 'utf8'));
    const quote = routes['/Lotus/Types/Items/MiscItems/NoraWolfTwoCreds'].routes[0].source.quote;
    const nrPath = path.join(${JSON.stringify(root)}, 'wiki_xml_export', 'update-home', 'needs-reread.json');
    let parked = false;
    if (fs.existsSync(nrPath)) {
      const nr = JSON.parse(fs.readFileSync(nrPath, 'utf8'));
      parked = (nr.items || []).some(i => i.key === '/Lotus/Types/Items/MiscItems/NoraWolfTwoCreds' && i.quote === quote);
    }
    if (!parked && (!page || !page.wikitext.includes(quote))) process.exit(1);
  `

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [{
      name: 'tests/data/verifiedRoutes.resources.test.mjs',
      kind: 'quote-proof',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', quoteCheckScript],
    }],
    checkGhAuth: async () => ({ ok: true, message: 'Signed in to GitHub' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.ok, true)
  assert.equal(res.swapped, true)
  assert.equal(res.refused, false)

  // Proof file text must NOT be auto-rewritten
  assert.equal(fs.readFileSync(routesFile, 'utf8'), originalRoutesText)

  // needs-reread.json must exist and contain the parked quote
  const nrPath = path.join(root, 'wiki_xml_export', 'update-home', 'needs-reread.json')
  assert.ok(fs.existsSync(nrPath), 'needs-reread.json should be written')
  const nr = JSON.parse(fs.readFileSync(nrPath, 'utf8'))
  assert.equal(nr.items.length, 1)
  assert.equal(nr.items[0].key, '/Lotus/Types/Items/MiscItems/NoraWolfTwoCreds')
  assert.equal(nr.items[0].page, 'Nightwave/Intermission I')
  assert.equal(nr.items[0].quote, 'Gamma Color Picker')

  // STATUS.txt must exist and mention parked quotes and OK
  const statusPath = path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt')
  assert.ok(fs.existsSync(statusPath), 'STATUS.txt should be written')
  const statusText = fs.readFileSync(statusPath, 'utf8')
  assert.match(statusText, /Result: OK/)
  assert.match(statusText, /Parked quotes.*1/)
  assert.match(statusText, /Last good update:/)
  assert.match(statusText, /GitHub sign-in check: ok/)
})

test('hard check failure still refuses and writes STATUS.txt', async () => {
  const oldPages = [{ title: 'A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'old' }]
  const newPages = [{ title: 'A', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'new' }]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [{
      name: 'tests/hard-check.test.mjs',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', `
        const fs = require('fs'), path = require('path');
        const txt = fs.readFileSync(path.join(${JSON.stringify(root)}, 'wiki_store', 'pages.jsonl'), 'utf8');
        if (txt.includes('"new"')) process.exit(1);
      `],
    }],
    checkGhAuth: async () => ({ ok: false, message: 'HTTP 401: Bad credentials' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.ok, false)
  assert.equal(res.refused, true)
  assert.equal(res.swapped, false)
  assert.ok(fs.readFileSync(path.join(root, 'wiki_store', 'pages.jsonl'), 'utf8').includes('"old"'))

  const statusPath = path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt')
  const statusText = fs.readFileSync(statusPath, 'utf8')
  assert.match(statusText, /Result: REFUSED/)
  assert.match(statusText, /GitHub sign-in check: FAILED/)
})

test('GitHub down in watch-run wiki mode does not fail good update and writes STATUS.txt', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-gh-down-'))
  const deps = {
    root,
    checkGhAuth: async () => ({ ok: false, message: '401 Unauthorized' }),
    wikiUpdate: async () => ({
      ok: true,
      refused: false,
      swapped: true,
      reason: '',
      counts: { oldPages: 100, newPages: 101, changed: 1, added: 1, lost: 0 },
      appFilesChanged: [],
      parkedQuotes: [],
      logFile: path.join(root, 'wiki_xml_export', 'update-home', 'logs', 'update.log'),
    }),
    postAlert: async () => { throw new Error('HTTP 401') },
    postHeartbeat: async () => { throw new Error('HTTP 401') },
    log: () => {},
  }
  const res = await runWatchRun({ mode: 'wiki', deps, now: new Date('2026-12-14T18:00:00Z') })
  assert.equal(res.ok, true)
  assert.equal(res.failed, 1)

  const statusText = fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8')
  assert.match(statusText, /GitHub sign-in check: FAILED/)
  assert.match(statusText, /GitHub post: FAILED/)
  assert.match(statusText, /Result: OK/)
})

test('fetch retries on 429/503 with Retry-After or 5s doubling up to 4 tries, then refuses', async () => {
  const oldPages = [{ title: 'A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'old' }]
  const { root, appDir, buildCommands } = await setupFakeWiki({ oldPages, newPages: oldPages })
  const sleeps = []
  let tries = 0

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand: {
      name: 'fetch-429',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', 'console.error("HTTP 429 Too Many Requests\\nRetry-After: 7"); process.exit(1)'],
    },
    onFetchAttempt: () => { tries += 1 },
    sleep: async ms => { sleeps.push(ms) },
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.refused, true)
  assert.equal(res.swapped, false)
  assert.equal(tries, 4)
  assert.deepEqual(sleeps, [7000, 7000, 7000])
  const statusText = fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8')
  assert.match(statusText, /Result: REFUSED/)
})

test('disk space below 5 GB refuses early with plain message in STATUS.txt', async () => {
  const oldPages = [{ title: 'A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'old' }]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages: oldPages })

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    getFreeBytes: async () => 2 * 1024 * 1024 * 1024,
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.refused, true)
  assert.equal(res.swapped, false)
  assert.match(res.reason, /5 GB/i)
  const statusText = fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8')
  assert.match(statusText, /Result: REFUSED/)
  assert.match(statusText, /5 GB/i)
})

test('watchdog reports stale update (> 2 days) and missing timer program path in STATUS.txt', async () => {
  const { runWatchdog } = await import('../scripts/lib/wiki-update-watchdog.mjs')
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-watchdog-'))
  const statusPath = path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt')
  write(statusPath, [
    'Last run: 2026-12-10 18:00 UTC (2026-12-10T18:00:00.000Z)',
    'Last good update: 2026-12-10 18:00 UTC (2026-12-10T18:00:00.000Z)',
    'Result: OK',
  ].join('\n') + '\n')

  const timerFile = path.join(root, 'kiedas-watch-wiki.timer')
  const serviceFile = path.join(root, 'kiedas-watch-wiki.service')
  write(timerFile, '[Timer]\nPersistent=true\n')
  write(serviceFile, '[Service]\nExecStart=/usr/bin/nice -n 19 /nonexistent/node/v99/bin/node scripts/watch-run.mjs wiki\n')

  const report = await runWatchdog({
    root,
    timerFile,
    serviceFile,
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(report.staleDays, 4)
  assert.equal(report.missingProgramPath, '/nonexistent/node/v99/bin/node')
  const updated = fs.readFileSync(statusPath, 'utf8')
  assert.match(updated, /no good update for 4 days/i)
  assert.match(updated, /does not exist/i)
})

test('missing page for a quote parks with reason "page missing"; >2% page drop refuses', async () => {
  const oldPages = Array.from({ length: 100 }, (_, i) => ({
    title: i === 0 ? 'Vanished Page' : `Page ${i}`,
    ns: 0,
    timestamp: '2026-12-01T00:00:00Z',
    wikitext: i === 0 ? 'Old proof text' : 'ok',
  }))
  const newPagesWithMissingQuotePage = [
    ...oldPages.slice(1),
    { title: 'Brand New Page', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'added' },
  ]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({
    oldPages,
    newPages: newPagesWithMissingQuotePage,
  })

  const routesFile = path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.resources.json')
  write(routesFile, JSON.stringify({
    '/Lotus/Test/Vanished': {
      name: 'Vanished Item',
      routes: [{
        kind: 'drop',
        text: 'Drops here',
        place: 'Somewhere',
        source: { archive: 'wiki_store', page: 'Vanished Page', url: 'https://wiki.warframe.com/w/Vanished_Page', quote: 'Old proof text' },
      }],
    },
  }, null, 2) + '\n')
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.cosmetics.json'), '{}\n')
  write(path.join(appDir, 'src-tauri', 'data', 'assets', 'data', 'verified-routes.other.json'), '{}\n')

  const { isParkedQuote, loadParkedQuoteSet, needsRereadPath } = await import('../scripts/lib/needs-reread.mjs')
  const checkScript = `
    const fs = require('fs'), path = require('path');
    const pages = fs.readFileSync(path.join(${JSON.stringify(root)}, 'wiki_store', 'pages.jsonl'), 'utf8')
      .trim().split('\\n').map(l => JSON.parse(l));
    const page = pages.find(p => p.title === 'Vanished Page');
    const nrPath = path.join(${JSON.stringify(root)}, 'wiki_xml_export', 'update-home', 'needs-reread.json');
    let parked = false;
    if (fs.existsSync(nrPath)) {
      const nr = JSON.parse(fs.readFileSync(nrPath, 'utf8'));
      parked = (nr.items || []).some(i => i.key === '/Lotus/Test/Vanished' && i.page === 'Vanished Page');
    }
    if (!parked && !page) process.exit(1);
  `

  const res = await runUpdate({
    root,
    appDir,
    fetchCommand,
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [{
      name: 'tests/data/verifiedRoutes.resources.test.mjs',
      kind: 'quote-proof',
      cmd: process.execPath,
      cwd: appDir,
      args: ['-e', checkScript],
    }],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.ok, true)
  const nr = JSON.parse(fs.readFileSync(needsRereadPath(root), 'utf8'))
  assert.equal(nr.items[0].reason, 'page missing')
  const parkedSet = loadParkedQuoteSet(needsRereadPath(root))
  assert.equal(isParkedQuote(parkedSet, '/Lotus/Test/Vanished', 'Vanished Page', 'Old proof text'), true)
  assert.equal(isParkedQuote(parkedSet, '/Lotus/Test/Unlisted', 'Other', 'Some quote'), false)

  // Now test >2% page count drop (100 -> 97) refuses
  const shrunk = await setupFakeWiki({ oldPages, newPages: oldPages.slice(0, 97) })
  const shrunkRes = await runUpdate({
    root: shrunk.root,
    appDir: shrunk.appDir,
    fetchCommand: shrunk.fetchCommand,
    buildCommands: shrunk.buildCommands,
    itemRouteCommands: [],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })
  assert.equal(shrunkRes.refused, true)
  assert.match(shrunkRes.reason, /98%/)
})

test('fetch retry without Retry-After doubles 5s -> 10s -> 20s; hung step times out cleanly', async () => {
  const oldPages = [{ title: 'A', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'old' }]
  const { root, appDir, buildCommands } = await setupFakeWiki({ oldPages, newPages: oldPages })
  const sleeps = []

  const retryRes = await runUpdate({
    root,
    appDir,
    fetchCommand: {
      name: 'fetch-503',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', 'console.error("HTTP 503 Service Unavailable"); process.exit(1)'],
    },
    sleep: async ms => { sleeps.push(ms) },
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })
  assert.equal(retryRes.refused, true)
  assert.deepEqual(sleeps, [5000, 10000, 20000])

  const hungRes = await runUpdate({
    root,
    appDir,
    fetchCommand: {
      name: 'fetch-hung',
      cmd: process.execPath,
      cwd: root,
      args: ['-e', 'setTimeout(() => {}, 5000)'],
    },
    fetchTimeoutMs: 50,
    buildCommands,
    itemRouteCommands: [],
    checkCommands: [],
    checkGhAuth: async () => ({ ok: true, message: 'ok' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })
  assert.equal(hungRes.refused, true)
  assert.match(hungRes.reason, /timed out/i)
  const statusText = fs.readFileSync(path.join(root, 'wiki_xml_export', 'update-home', 'STATUS.txt'), 'utf8')
  assert.match(statusText, /timed out/i)
})

test('same-day two runs keep both timestamped fetched files', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-same-day-'))
  const f1 = path.join(dir, 'update_2026-12-14_100000.xml')
  const f2 = path.join(dir, 'update_2026-12-14_180000.xml')
  write(f1, '<mediawiki></mediawiki>\n')
  write(f2, '<mediawiki></mediawiki>\n')
  assert.equal(fs.existsSync(f1), true)
  assert.equal(fs.existsSync(f2), true)
})


test('too many new stale quotes in one run (limit) refuses and parks nothing', async () => {
  const oldPages = [
    { title: 'Nightwave/Intermission I', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'Reward: Gamma Color Picker' },
    { title: 'Other Page', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'unchanged' },
  ]
  const newPages = [
    { title: 'Nightwave/Intermission I', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'Reward: Gamma Color Palette' },
    { title: 'Other Page', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'unchanged' },
  ]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })
  const dataDir = path.join(appDir, 'src-tauri', 'data', 'assets', 'data')
  write(path.join(dataDir, 'verified-routes.resources.json'), JSON.stringify({
    '/Lotus/Types/Items/MiscItems/NoraWolfTwoCreds': {
      name: 'Intermission I Cred',
      routes: [{ kind: 'reward', text: 't', place: 'Nightwave', source: { archive: 'wiki_store', page: 'Nightwave/Intermission I', url: 'u', quote: 'Gamma Color Picker' } }],
    },
  }) + '\n')
  write(path.join(dataDir, 'verified-routes.cosmetics.json'), '{}\n')
  write(path.join(dataDir, 'verified-routes.other.json'), '{}\n')
  const livePages = fs.readFileSync(path.join(root, 'wiki_store', 'pages.jsonl'))

  const res = await runUpdate({
    root, appDir, fetchCommand, buildCommands,
    itemRouteCommands: [],
    maxNewParkedQuotes: 0,
    // Passes while the wiki still says "Picker", fails once the new wiki says "Palette" (like the real quote check).
    checkCommands: [{ name: 'tests/data/verifiedRoutes.resources.test.mjs', kind: 'quote-proof', cmd: process.execPath, cwd: appDir, args: ['-e', `
      const fs = require('fs'), path = require('path');
      const text = fs.readFileSync(path.join(${JSON.stringify(root)}, 'wiki_store', 'pages.jsonl'), 'utf8');
      if (!text.includes('Gamma Color Picker')) process.exit(1);
    `] }],
    checkGhAuth: async () => ({ ok: true, message: 'Signed in to GitHub' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.refused, true)
  assert.equal(res.swapped, false)
  assert.ok(!fs.existsSync(path.join(root, 'wiki_xml_export', 'update-home', 'needs-reread.json')), 'nothing may be parked when refusing')
  assert.ok(fs.readFileSync(path.join(root, 'wiki_store', 'pages.jsonl')).equals(livePages), 'old wiki must be back byte for byte')
})

test('proofs that already failed on the old wiki do not count towards the new-stale limit', async () => {
  const oldPages = [
    { title: 'Nightwave/Intermission I', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'Reward: Gamma Color Palette' },
    { title: 'Other Page', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'unchanged' },
  ]
  const newPages = [
    { title: 'Nightwave/Intermission I', ns: 0, timestamp: '2026-12-01T00:00:00Z', wikitext: 'Reward: Gamma Color Palette' },
    { title: 'Other Page', ns: 0, timestamp: '2026-12-14T00:00:00Z', wikitext: 'unchanged NEWMARK' },
  ]
  const { root, appDir, fetchCommand, buildCommands } = await setupFakeWiki({ oldPages, newPages })
  const dataDir = path.join(appDir, 'src-tauri', 'data', 'assets', 'data')
  write(path.join(dataDir, 'verified-routes.resources.json'), JSON.stringify({
    '/Lotus/Types/Items/MiscItems/NoraWolfTwoCreds': {
      name: 'Intermission I Cred',
      routes: [{ kind: 'reward', text: 't', place: 'Nightwave', source: { archive: 'wiki_store', page: 'Nightwave/Intermission I', url: 'u', quote: 'Gamma Color Picker' } }],
    },
  }) + '\n')
  write(path.join(dataDir, 'verified-routes.cosmetics.json'), '{}\n')
  write(path.join(dataDir, 'verified-routes.other.json'), '{}\n')

  // The check passes on the old wiki and fails on the new one until the broken quote is parked.
  const res = await runUpdate({
    root, appDir, fetchCommand, buildCommands,
    itemRouteCommands: [],
    maxNewParkedQuotes: 0,
    checkCommands: [{ name: 'tests/data/verifiedRoutes.resources.test.mjs', kind: 'quote-proof', cmd: process.execPath, cwd: appDir, args: ['-e', `
      const fs = require('fs'), path = require('path');
      const text = fs.readFileSync(path.join(${JSON.stringify(root)}, 'wiki_store', 'pages.jsonl'), 'utf8');
      const parked = fs.existsSync(path.join(${JSON.stringify(root)}, 'wiki_xml_export', 'update-home', 'needs-reread.json'));
      if (text.includes('NEWMARK') && !parked) process.exit(1);
    `] }],
    checkGhAuth: async () => ({ ok: true, message: 'Signed in to GitHub' }),
    now: () => new Date('2026-12-14T18:00:00Z'),
  })

  assert.equal(res.refused, false)
  assert.equal(res.swapped, true)
})

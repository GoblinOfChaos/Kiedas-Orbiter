import test from 'node:test'
import assert from 'node:assert/strict'
import { runWatchRun } from '../scripts/watch-run.mjs'

function makeRecorder(overrides = {}) {
  const calls = {
    deWatch: 0,
    readLatest: 0,
    wikiUpdate: [],
    alerts: [],
    heartbeats: [],
    logs: [],
  }
  const deps = {
    async deWatch() {
      calls.deWatch++
      return overrides.deWatch ? overrides.deWatch() : { code: 0, output: '' }
    },
    async readLatest() {
      calls.readLatest++
      return overrides.readLatest ? overrides.readLatest() : null
    },
    async wikiUpdate(opts) {
      calls.wikiUpdate.push(opts)
      return overrides.wikiUpdate ? overrides.wikiUpdate(opts) : {
        ok: true,
        refused: false,
        swapped: true,
        reason: null,
        counts: { oldPages: 100, newPages: 100, changed: 0, added: 0, lost: 0 },
        appFilesChanged: [],
        logFile: '/tmp/fake.log',
      }
    },
    async postAlert(args) {
      calls.alerts.push(args)
      if (overrides.postAlert) return overrides.postAlert(args)
      return { action: args.dry ? 'dry' : 'created', number: 1 }
    },
    async postHeartbeat(args) {
      calls.heartbeats.push(args)
      if (overrides.postHeartbeat) return overrides.postHeartbeat(args)
      return { action: args.dry ? 'dry' : 'edited', number: 2 }
    },
    log(line) {
      calls.logs.push(line)
    },
  }
  return { calls, deps }
}

const FIXED_NOW = new Date('2026-12-02T03:04:00Z')

test('new unread game data sends one alert', async () => {
  const { calls, deps } = makeRecorder()
  deps.coverageReport = async () => ({ ok: true, lines: ['Coverage'], firstRun: false, addedNames: ['ExportWeapons: /a/b'], addedLabels: ['ExportWeapons: Example'] })
  const result = await runWatchRun({ mode: 'game', deps })
  assert.equal(result.ok, true)
  assert.equal(calls.alerts.length, 1)
  assert.equal(calls.alerts[0].key, 'unread-game-data')
  assert.equal(calls.alerts[0].title, 'New game data the app does not show yet')
  assert.match(calls.alerts[0].body, /1 new entries.*\n- ExportWeapons: Example\nThis comes from the game's own published data files\./)
})

test('no unread data alert on first run or without additions', async () => {
  for (const coverage of [
    { firstRun: false, addedNames: [], addedLabels: [] },
    { firstRun: true, addedNames: ['/a/b'], addedLabels: ['Example'] },
  ]) {
    const { calls, deps } = makeRecorder()
    deps.coverageReport = async () => ({ ok: true, lines: [], ...coverage })
    await runWatchRun({ mode: 'game', deps })
    assert.equal(calls.alerts.length, 0)
  }
})

test('unread data alert limits names and records failed posts', async () => {
  const { calls, deps } = makeRecorder({ postAlert: () => { throw new Error('post failed') } })
  deps.coverageReport = async () => ({ ok: true, lines: [], firstRun: false, addedNames: Array(22).fill('/a/b'), addedLabels: Array.from({ length: 22 }, (_, i) => `Name ${i + 1}`) })
  const result = await runWatchRun({ mode: 'game', deps })
  assert.equal(result.ok, false)
  assert.equal(result.failed, 1)
  assert.equal(calls.heartbeats.length, 1)
  assert.match(calls.alerts[0].body, /- Name 20\nAnd 2 more\./)
  assert.doesNotMatch(calls.alerts[0].body, /Name 21/)
})

test('game coverage appears in the results and heartbeat', async () => {
  const { calls, deps } = makeRecorder()
  deps.coverageReport = async () => ({ ok: true, lines: ['Coverage example', 'New since last run: 1'] })
  const result = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(result.ok, true)
  assert.ok(result.lines.includes('Coverage example'))
  assert.match(calls.heartbeats[0].text, /Coverage example\nNew since last run: 1/)
})

test('a coverage error leaves the game check successful', async () => {
  const { calls, deps } = makeRecorder()
  deps.coverageReport = async () => { throw new Error('example failure') }
  const result = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(result.ok, true)
  assert.ok(result.lines.includes('Coverage step: could not run (example failure)'))
  assert.match(calls.heartbeats[0].text, /Coverage step: could not run \(example failure\)/)
})

test('coverage is skipped for dry and failed game checks', async () => {
  const { deps } = makeRecorder()
  deps.coverageReport = async () => { throw new Error('should not run') }
  const dry = await runWatchRun({ mode: 'game', deps, dry: true })
  assert.equal(dry.lines.some(line => line.includes('Coverage step:')), false)
  deps.deWatch = async () => ({ code: 2 })
  const failed = await runWatchRun({ mode: 'game', deps })
  assert.equal(failed.lines.some(line => line.includes('Coverage step:')), false)
})

test('game mode with nothing changed posts one heartbeat and no alerts', async () => {
  const { calls, deps } = makeRecorder({
    readLatest: () => ({
      addedItems: [],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
  })
  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, true)
  assert.equal(res.posted, 1)
  assert.equal(res.failed, 0)
  assert.equal(calls.alerts.length, 0)
  assert.equal(calls.heartbeats.length, 1)
  assert.match(calls.heartbeats[0].text, /^Last check: 2026-12-02 03:04 UTC\nGame data check: ok, nothing changed$/)
})

test('game mode with one new item posts alert and heartbeat with singular count', async () => {
  const { calls, deps } = makeRecorder({
    readLatest: () => ({
      addedItems: [{ list: 'ExportWarframes_en.json::ExportWarframes', uniqueName: '/Lotus/Powersuits/Test/TestSuit', name: 'Testframe', hidden: false }],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
  })
  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, true)
  assert.equal(res.posted, 2)
  assert.equal(res.failed, 0)
  assert.equal(calls.alerts.length, 1)
  assert.equal(calls.alerts[0].key, 'new-item:/Lotus/Powersuits/Test/TestSuit')
  assert.equal(calls.heartbeats.length, 1)
  assert.match(calls.heartbeats[0].text, /^Last check: 2026-12-02 03:04 UTC\nGame data check: ok, 1 new item, 0 missing items$/)
})

test('game mode when deWatch returns code 2 posts failed alert and FAILED heartbeat with ok false', async () => {
  const { calls, deps } = makeRecorder({
    deWatch: () => ({ code: 2, output: 'Could not download' }),
  })
  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, false)
  assert.equal(res.posted, 2)
  assert.equal(res.failed, 0)
  assert.equal(calls.alerts.length, 1)
  assert.equal(calls.alerts[0].key, 'game-check-failed')
  assert.equal(calls.alerts[0].title, 'Game data check could not run')
  assert.equal(calls.heartbeats.length, 1)
  assert.match(calls.heartbeats[0].text, /Game data check: FAILED/)
})

test('one failing postAlert does not stop the heartbeat and sets ok to false', async () => {
  const { calls, deps } = makeRecorder({
    readLatest: () => ({
      addedItems: [{ list: 'ExportWarframes_en.json::ExportWarframes', uniqueName: '/Lotus/Test/One', name: 'One', hidden: false }],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
    postAlert: () => {
      throw new Error('gh network error')
    },
  })
  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, false)
  assert.equal(res.posted, 1)
  assert.equal(res.failed, 1)
  assert.equal(calls.alerts.length, 1)
  assert.equal(calls.heartbeats.length, 1)
  assert.equal(calls.logs.length, 1)
  assert.match(calls.logs[0], /gh network error/)
})

test('wiki mode ok with changes and app files changed posts heartbeat with second line and no alert', async () => {
  const { calls, deps } = makeRecorder({
    wikiUpdate: () => ({
      ok: true,
      refused: false,
      swapped: true,
      reason: null,
      counts: { oldPages: 500, newPages: 502, changed: 3, added: 2, lost: 0 },
      appFilesChanged: ['modules/a.json', 'modules/b.json'],
      logFile: '/home/user/update.log',
    }),
  })
  const res = await runWatchRun({ mode: 'wiki', deps, now: FIXED_NOW })
  assert.equal(res.ok, true)
  assert.equal(res.posted, 1)
  assert.equal(res.failed, 0)
  assert.equal(calls.alerts.length, 0)
  assert.equal(calls.heartbeats.length, 1)
  const lines = calls.heartbeats[0].text.split('\n')
  assert.equal(lines[0], 'Last check: 2026-12-02 03:04 UTC')
  assert.equal(lines[1], 'Wiki update: ok, 3 pages changed, 2 added, 0 lost')
  assert.equal(lines[2], "The app's built-in files changed (2) and need a new app build to be used.")
})

test('wiki mode refused hides unsafe reason path and posts refused alert and heartbeat', async () => {
  const { calls, deps } = makeRecorder({
    wikiUpdate: () => ({
      ok: false,
      refused: true,
      swapped: false,
      reason: 'Check failed at /home/jedwards/secret/file.mjs',
      counts: { oldPages: 500, newPages: 499, changed: 1, added: 0, lost: 1 },
      appFilesChanged: [],
      logFile: '/home/jedwards/logs/update.log',
    }),
  })
  const res = await runWatchRun({ mode: 'wiki', deps, now: FIXED_NOW })
  assert.equal(res.ok, false)
  assert.equal(res.posted, 2)
  assert.equal(res.failed, 0)
  assert.equal(calls.alerts.length, 1)
  assert.equal(calls.alerts[0].key, 'wiki-update-refused')
  assert.equal(calls.alerts[0].title, 'Wiki update was refused')
  assert.equal(calls.alerts[0].body.includes('/home/'), false)
  assert.match(calls.alerts[0].body, /The reason is in the log on the computer\./)
  assert.equal(calls.heartbeats.length, 1)
  assert.match(calls.heartbeats[0].text, /Wiki update: REFUSED/)
})

test('wiki mode when wikiUpdate throws treats it as refusal with generic sentence', async () => {
  const { calls, deps } = makeRecorder({
    wikiUpdate: () => {
      throw new Error('Crash at /tmp/work/build')
    },
  })
  const res = await runWatchRun({ mode: 'wiki', deps, now: FIXED_NOW })
  assert.equal(res.ok, false)
  assert.equal(res.posted, 2)
  assert.equal(res.failed, 0)
  assert.equal(calls.alerts.length, 1)
  assert.equal(calls.alerts[0].key, 'wiki-update-refused')
  assert.equal(calls.alerts[0].body.includes('/tmp/'), false)
  assert.match(calls.alerts[0].body, /The reason is in the log on the computer\./)
  assert.equal(calls.heartbeats.length, 1)
  assert.match(calls.heartbeats[0].text, /Wiki update: REFUSED/)
})

test('dry mode passes dry: true to all post calls and wikiUpdate', async () => {
  const gameRec = makeRecorder({
    readLatest: () => ({
      addedItems: [{ list: 'ExportWeapons_en.json::ExportWeapons', uniqueName: '/Lotus/Weapons/DryTest', name: 'DryWeapon', hidden: false }],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
  })
  const gameRes = await runWatchRun({ mode: 'game', deps: gameRec.deps, now: FIXED_NOW, dry: true })
  assert.equal(gameRes.ok, true)
  assert.equal(gameRec.calls.alerts[0].dry, true)
  assert.equal(gameRec.calls.heartbeats[0].dry, true)

  const wikiRec = makeRecorder()
  const wikiRes = await runWatchRun({ mode: 'wiki', deps: wikiRec.deps, now: FIXED_NOW, dry: true })
  assert.equal(wikiRes.ok, true)
  assert.deepEqual(wikiRec.calls.wikiUpdate, [{ dry: true }])
  assert.equal(wikiRec.calls.heartbeats[0].dry, true)
})

test('writes new-items list for added items, skips hidden ones, and skips dry runs', async () => {
  const written = []
  const { deps } = makeRecorder({
    readLatest: () => ({
      addedItems: [
        { list: 'ExportWarframes_en.json::ExportWarframes', uniqueName: '/Lotus/A', name: 'Alpha Frame', hidden: false },
        { list: 'ExportWarframes_en.json::ExportWarframes', uniqueName: '/Lotus/H', name: 'Secret Frame', hidden: true },
        { list: 'ExportWeapons_en.json::ExportWeapons', uniqueName: '/Lotus/B', name: 'Beta Rifle', hidden: false },
      ],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
  })
  deps.writeNewItems = (names, text) => { written.push({ names, text }) }

  const dryRes = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW, dry: true })
  assert.equal(dryRes.ok, true)
  assert.equal(written.length, 0)

  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, true)
  assert.equal(written.length, 1)
  assert.deepEqual(written[0].names, ['Alpha Frame', 'Beta Rifle'])
  assert.equal(written[0].text, '# new items since the last daily run (2026-12-02 03:04 UTC)\nAlpha Frame\nBeta Rifle\n')
})

test('deduplicates added items and coverage labels and strips table prefix', async () => {
  const written = []
  const { deps } = makeRecorder({
    readLatest: () => ({
      addedItems: [
        { list: 'ExportWeapons_en.json::ExportWeapons', uniqueName: '/Lotus/B', name: 'Beta Rifle', hidden: false },
        { list: 'ExportWeapons_en.json::ExportWeapons', uniqueName: '/Lotus/B2', name: 'Beta Rifle', hidden: false },
      ],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
  })
  deps.coverageReport = async () => ({
    ok: true,
    lines: ['Coverage'],
    firstRun: false,
    addedNames: ['ExportWeapons: /a', 'ExportWeapons: /b', 'ExportFlavour: /c'],
    addedLabels: ['ExportWeapons: Beta Rifle', 'ExportWeapons: Gamma Blade', 'Flavour Glyph', 'ExportArcanes: Gamma Blade'],
  })
  deps.writeNewItems = (names, text) => { written.push({ names, text }) }

  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, true)
  assert.deepEqual(written[0].names, ['Beta Rifle', 'Gamma Blade', 'Flavour Glyph'])

  // When coverageReport has firstRun: true, addedLabels are ignored
  written.length = 0
  deps.coverageReport = async () => ({
    ok: true,
    lines: ['Coverage'],
    firstRun: true,
    addedNames: ['ExportWeapons: /x'],
    addedLabels: ['ExportWeapons: Should Not Appear'],
  })
  await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.deepEqual(written[0].names, ['Beta Rifle'])
})

test('empty new-items case writes only the comment line', async () => {
  const written = []
  const { deps } = makeRecorder({
    readLatest: () => ({
      addedItems: [],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
  })
  deps.writeNewItems = (names, text) => { written.push({ names, text }) }

  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, true)
  assert.equal(written.length, 1)
  assert.deepEqual(written[0].names, [])
  assert.equal(written[0].text, '# new items since the last daily run (2026-12-02 03:04 UTC)\n')
})

test('a failing writeNewItems does not fail the run or post an alert', async () => {
  const { calls, deps } = makeRecorder({
    readLatest: () => ({
      addedItems: [{ list: 'ExportWarframes_en.json::ExportWarframes', uniqueName: '/Lotus/A', name: 'Alpha Frame', hidden: false }],
      removedItems: [],
      shrunkLists: [],
      checkedAt: '2026-12-02T03:04:00.000Z',
    }),
  })
  const initialAlerts = calls.alerts.length
  deps.writeNewItems = async () => { throw new Error('disk full') }

  const res = await runWatchRun({ mode: 'game', deps, now: FIXED_NOW })
  assert.equal(res.ok, true)
  assert.equal(res.failed, 0)
  assert.equal(calls.alerts.length, initialAlerts + 1) // only the new-item alert from latest, no write-failure alert
  assert.ok(res.lines.includes('New-items list: could not write (disk full)'))
})

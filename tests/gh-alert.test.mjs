// TASK-162-3: offline tests for scripts/gh-alert.mjs.
// Every test uses a fake `run` that records its calls; no network and no real
// `gh` program is touched.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assertPublicSafe,
  markerFor,
  postAlert,
  postHeartbeat,
  alertsFromDeWatch,
  plainListName,
} from '../scripts/gh-alert.mjs'

function fakeRun(script) {
  const calls = []
  const run = async args => {
    calls.push([...args])
    return script(args, calls)
  }
  run.calls = calls
  return run
}

function denyAll(args) {
  throw new Error('run must not be called, got: ' + JSON.stringify(args))
}

test('assertPublicSafe accepts a plain message', () => {
  assert.doesNotThrow(() => assertPublicSafe('New item in the game data: Kelgin Specter'))
  assert.doesNotThrow(() => assertPublicSafe('Game data list got smaller: Mods (12 fewer).'))
})

test('assertPublicSafe rejects local paths', () => {
  for (const bad of ['see /home/someone/file.txt', 'wrote /tmp/out.json', 'on drive C:\\Users']) {
    assert.throws(() => assertPublicSafe(bad), Error, bad)
  }
})

test('assertPublicSafe rejects @handles', () => {
  assert.throws(() => assertPublicSafe('contact @someone please'), Error)
})

test('assertPublicSafe rejects token shapes and secret words', () => {
  for (const bad of ['key ghp_abc123', 'key gho_abc123', 'key github_pat_abc123', 'my token here', 'password: x']) {
    assert.throws(() => assertPublicSafe(bad), Error, bad)
  }
})

test('assertPublicSafe rejects helper names', () => {
  for (const bad of ['made by Codex', 'made by Claude', 'made by Mistral', 'made by Gemini', 'made by Antigravity']) {
    assert.throws(() => assertPublicSafe(bad), Error, bad)
  }
})

test('markerFor returns the hidden wiki-watch line', () => {
  assert.equal(markerFor('new-item:X'), '<!-- wiki-watch:new-item:X -->')
})

test('plainListName strips the file and Export prefix', () => {
  assert.equal(plainListName('ExportWarframes_en.json::ExportWarframes'), 'Warframes')
})

test('postAlert creates a new issue when none exists', async () => {
  const run = fakeRun(args => {
    if (args[0] === 'issue' && args[1] === 'list') return { code: 0, stdout: '[]', stderr: '' }
    return { code: 0, stdout: 'https://github.com/OWNER/NAME/issues/42', stderr: '' }
  })
  const res = await postAlert({ run, key: 'new-item:/Lotus/Things', title: 'New item in the game data: Thing', body: 'A new item appeared.', labels: ['wiki-watch'] })
  assert.equal(res.action, 'created')
  assert.equal(res.number, 42)
  const create = run.calls.find(args => args[1] === 'create')
  assert.ok(create, 'expected an issue create call')
  assert.ok(create.includes('--title'))
  assert.ok(create.includes('New item in the game data: Thing'))
  assert.ok(create.join(' ').includes(markerFor('new-item:/Lotus/Things')))
  assert.ok(create.includes('--label'))
  assert.equal(run.calls.filter(args => args[1] === 'create').length, 1)
})

test('postAlert comments on the issue that carries the marker', async () => {
  const marker = markerFor('new-item:/Lotus/Things')
  const run = fakeRun(args => {
    if (args[0] === 'issue' && args[1] === 'list') {
      return { code: 0, stdout: JSON.stringify([
        { number: 5, body: 'an old issue without the marker' },
        { number: 7, body: `standing alert\n${marker}\n` },
      ]), stderr: '' }
    }
    return { code: 0, stdout: '', stderr: '' }
  })
  const res = await postAlert({ run, key: 'new-item:/Lotus/Things', title: 'T', body: 'A new note.' })
  assert.equal(res.action, 'commented')
  assert.equal(res.number, 7)
  const comment = run.calls.find(args => args[1] === 'comment')
  assert.ok(comment, 'expected an issue comment call')
  assert.equal(comment[2], '7')
  assert.ok(comment.includes('A new note.'))
})

test('postAlert never calls close or delete', async () => {
  const marker = markerFor('shrunk-list:Mods')
  const run = fakeRun(args => {
    if (args[1] === 'list') return { code: 0, stdout: JSON.stringify([{ number: 3, body: `x\n${marker}` }]), stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  })
  await postAlert({ run, key: 'shrunk-list:Mods', title: 'T', body: 'B' })
  for (const args of run.calls) {
    assert.notEqual(args[1], 'close')
    assert.notEqual(args[1], 'delete')
    assert.equal(args.join(' ').includes('--delete'), false)
  }
})

test('postAlert with dry makes no calls', async () => {
  const run = fakeRun(denyAll)
  const res = await postAlert({ run, key: 'k', title: 'T', body: 'B', dry: true })
  assert.equal(res.action, 'dry')
  assert.equal(run.calls.length, 0)
})

test('postAlert throws a plain error when gh fails', async () => {
  const run = fakeRun(() => ({ code: 1, stdout: '', stderr: 'gh: not logged in' }))
  await assert.rejects(
    () => postAlert({ run, key: 'k', title: 'T', body: 'B' }),
    err => err instanceof Error && /not logged in/.test(err.message),
  )
})

test('a title or body with a local path makes postAlert throw before any call', async () => {
  const run = fakeRun(denyAll)
  await assert.rejects(() => postAlert({ run, key: 'k', title: 'see /home/me/x', body: 'B' }))
  await assert.rejects(() => postAlert({ run, key: 'k', title: 'T', body: 'see /home/me/x' }))
  assert.equal(run.calls.length, 0)
})

test('postHeartbeat creates the standing issue first, then edits it', async () => {
  let open = []
  let nextNumber = 100
  const run = fakeRun(args => {
    if (args[1] === 'list') return { code: 0, stdout: JSON.stringify(open), stderr: '' }
    if (args[1] === 'create') {
      const body = args[args.indexOf('--body') + 1]
      open = [{ number: nextNumber, body }]
      return { code: 0, stdout: `https://github.com/OWNER/NAME/issues/${nextNumber++}`, stderr: '' }
    }
    if (args[1] === 'edit') return { code: 0, stdout: '', stderr: '' }
    throw new Error('unexpected call: ' + JSON.stringify(args))
  })

  const first = await postHeartbeat({ run, text: 'Last check: 2026-12-02 08:55 UTC' })
  assert.equal(first.action, 'created')
  assert.equal(first.number, 100)
  const created = run.calls.find(args => args[1] === 'create')
  assert.ok(created.includes('Watcher status'))
  assert.ok(created.includes('--label'))
  assert.ok(created.join(' ').includes(markerFor('heartbeat')))

  const second = await postHeartbeat({ run, text: 'Last check: 2026-12-02 09:55 UTC' })
  assert.equal(second.action, 'edited')
  assert.equal(second.number, 100)
  const edit = run.calls.find(args => args[1] === 'edit')
  assert.ok(edit, 'expected an issue edit call')
  assert.equal(edit[2], '100')
  assert.ok(edit.join(' ').includes('09:55'))
  for (const args of run.calls) {
    assert.notEqual(args[1], 'close')
    assert.notEqual(args[1], 'delete')
  }
})

test('postHeartbeat with dry makes no calls', async () => {
  const run = fakeRun(denyAll)
  const res = await postHeartbeat({ run, text: 'Last check: 2026-12-02 08:55 UTC', dry: true })
  assert.equal(res.action, 'dry')
  assert.equal(run.calls.length, 0)
})

test('alertsFromDeWatch builds one alert per new, missing and shrunk entry', () => {
  const latest = {
    addedItems: [{ list: 'ExportWarframes_en.json::ExportWarframes', uniqueName: '/Lotus/X', name: 'X', hidden: true }],
    removedItems: [{ list: 'ExportMods_en.json::ExportMods', uniqueName: '/Lotus/Y', name: 'Y' }],
    shrunkLists: [{ list: 'ExportResources_en.json::ExportResources', before: 500, after: 490 }],
    changedFiles: [], newFiles: [], lostFiles: [],
    checkedAt: '2026-12-02T08:55:00Z',
  }
  const alerts = alertsFromDeWatch(latest)
  assert.equal(alerts.length, 3, 'first alerts: ' + JSON.stringify(alerts.slice(0, 3)))

  assert.equal(alerts[0].key, 'new-item:/Lotus/X')
  assert.equal(alerts[0].title, 'New item in the game data: X')
  assert.ok(alerts[0].body.includes('Warframes'), alerts[0].body)
  assert.ok(alerts[0].body.includes('hidden in the game'), alerts[0].body)
  assert.ok(alerts[0].body.includes('2026-12-02T08:55:00Z'), alerts[0].body)
  assert.ok(alerts[0].body.includes("This comes from the game's own published data files."), alerts[0].body)

  assert.equal(alerts[1].key, 'missing-item:/Lotus/Y')
  assert.equal(alerts[1].title, 'Item missing from the game data: Y')
  assert.ok(alerts[1].body.includes('Mods'), alerts[1].body)

  assert.equal(alerts[2].key, 'shrunk-list:Resources')
  assert.equal(alerts[2].title, 'Game data list got smaller: Resources')
  assert.ok(alerts[2].body.includes('500'), alerts[2].body)
  assert.ok(alerts[2].body.includes('490'), alerts[2].body)

  // Nothing we build may be private-unsafe.
  for (const alert of alerts) {
    assert.doesNotThrow(() => assertPublicSafe(alert.title), alert.title)
    assert.doesNotThrow(() => assertPublicSafe(alert.body), alert.body)
  }
})

test('alertsFromDeWatch caps at 10 plus one extra entry', () => {
  const addedItems = []
  for (let i = 0; i < 12; i++) {
    addedItems.push({ list: 'ExportMisc_en.json::ExportMisc', uniqueName: '/Lotus/I' + i, name: 'Item ' + i, hidden: false })
  }
  const alerts = alertsFromDeWatch({ addedItems, removedItems: [], shrunkLists: [], checkedAt: '2026-12-02T08:55:00Z' })
  assert.equal(alerts.length, 11, 'alerts: ' + JSON.stringify(alerts.slice(0, 3)))
  const extra = alerts[10]
  assert.equal(extra.key, 'more-items:2026-12-02T08:55:00Z')
  assert.equal(extra.title, 'More changes in the game data')
  assert.ok(/2 more changes/.test(extra.body), extra.body)
  for (const alert of alerts) {
    assert.doesNotThrow(() => assertPublicSafe(alert.title), alert.title)
    assert.doesNotThrow(() => assertPublicSafe(alert.body), alert.body)
  }
})

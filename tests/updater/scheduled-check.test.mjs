import test from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, entryChanges, shouldPost, isBlockedByOfficialServer } from '../../scripts/updater/scheduled-check.mjs'

const quiet = {
  date: '2026-12-17',
  watch: { changedFiles: [], newFiles: [], goneFiles: [] },
  unreachable: [],
  entries: { added: [], gone: [] },
  unsorted: { total: 220, was: 220 },
  drops: { unreadSections: [], onlyOfficial: [], onlyFan: [] },
  items: { onlyFan: [], onlyOfficialCount: 1260 },
  relics: { onlyFan: [], onlyOfficial: [], contentsDiffer: [] },
  varzia: { officialMissing: false, onlyOfficial: [], onlyFan: [] },
}

test('a quiet day has no findings and nothing to post', () => {
  const r = buildReport(quiet)
  assert.equal(r.hasFindings, false)
  assert.equal(shouldPost(r, null), false)
})

test('each kind of problem is named in plain words', () => {
  const r = buildReport({
    ...quiet,
    watch: { changedFiles: ['official-drop-page'], newFiles: ['ExportTau_en.json'], goneFiles: [] },
    unreachable: ['community drop list'],
    entries: { added: [{ uniqueName: '/Lotus/X/Brysko', name: 'Brysko' }], gone: [{ uniqueName: '/Lotus/Old', name: 'Old Thing' }] },
    unsorted: { total: 230, was: 220 },
    drops: { unreadSections: [{ section: 'oddThing', reason: 'unknown kind of section' }], onlyOfficial: ['Brysko Blueprint'], onlyFan: [] },
    items: { onlyFan: [{ uniqueName: '/Lotus/Y', name: 'Fan Only' }], onlyOfficialCount: 1260 },
    relics: { onlyFan: ['Axi Z1 Intact'], onlyOfficial: [], contentsDiffer: [] },
    varzia: { officialMissing: false, onlyOfficial: ['/Lotus/V'], onlyFan: [] },
  })
  assert.equal(r.hasFindings, true)
  for (const text of ['official-drop-page', 'ExportTau_en.json', 'community drop list', 'Brysko', 'Old Thing', '220 to 230', 'oddThing', 'Brysko Blueprint', 'Fan Only', 'Axi Z1 Intact', '/Lotus/V']) {
    assert.ok(r.markdown.includes(text), 'report names ' + text)
  }
})

test('the same findings are not posted twice; new ones are', () => {
  const a = buildReport({ ...quiet, drops: { ...quiet.drops, onlyOfficial: ['Brysko Blueprint'] } })
  const sameNextRun = buildReport({ ...quiet, date: '2026-12-18', drops: { ...quiet.drops, onlyOfficial: ['Brysko Blueprint'] } })
  assert.equal(shouldPost(a, null), true)
  assert.equal(shouldPost(sameNextRun, a.fingerprint), false)
  const more = buildReport({ ...quiet, drops: { ...quiet.drops, onlyOfficial: ['Brysko Blueprint', 'New Thing'] } })
  assert.equal(shouldPost(more, a.fingerprint), true)
})

test('new and gone official entries are found by ID; hidden-on-purpose ones are not counted', () => {
  const before = ['/A', '/B', '/C']
  const now = [{ uniqueName: '/A', name: 'A' }, { uniqueName: '/C', name: 'C' }, { uniqueName: '/D', name: 'D' }, { uniqueName: '/E', name: 'E', place: 'hidden' }]
  assert.deepEqual(entryChanges(before, now), { added: [{ uniqueName: '/D', name: 'D' }], gone: [{ uniqueName: '/B', name: '/B' }] })
  assert.deepEqual(entryChanges(null, now), { added: [], gone: [] }, 'first run reports nothing as new')
})

test('correction notes that stopped matching, and hidden-on-purpose entries that no longer match, are named', () => {
  const r = buildReport({
    ...quiet,
    corrections: {
      newlyMissing: [{ list: 'acquisition_overrides.mods', key: 'Renamed Mod' }],
      hiddenMissing: ['/Lotus/Gone/Placeholder'],
      checked: 13000, matchNothing: 900,
    },
  })
  assert.equal(r.hasFindings, true)
  for (const text of ['Renamed Mod', 'acquisition_overrides.mods', '/Lotus/Gone/Placeholder', 'Correction notes']) assert.ok(r.markdown.includes(text), 'report names ' + text)
  const same = buildReport({ ...quiet, corrections: { newlyMissing: [], hiddenMissing: [], checked: 13000, matchNothing: 900 } })
  assert.equal(same.hasFindings, false, 'known gaps alone do not trigger a post')
})

test('items that have no official picture are named when they are new since the last run', () => {
  const r = buildReport({ ...quiet, pictures: { newlyNoPicture: [{ uniqueName: '/Lotus/W/New', name: 'New Gun' }], noPictureTotal: 3 } })
  assert.equal(r.hasFindings, true)
  assert.match(r.markdown, /no official picture/)
  assert.ok(r.markdown.includes('New Gun'))
  const same = buildReport({ ...quiet, pictures: { newlyNoPicture: [], noPictureTotal: 3 } })
  assert.equal(same.hasFindings, false)
})

test('a thrown-away build is reported with its reasons', () => {
  const r = buildReport({ ...quiet, rejected: ['400 entries disappeared since the last good build.'] })
  assert.equal(r.hasFindings, true)
  assert.match(r.markdown, /thrown away and the last good one kept/)
  assert.match(r.markdown, /400 entries disappeared/)
})

test('a 403 from the official server means this machine is blocked, other errors are not', () => {
  assert.equal(isBlockedByOfficialServer(new Error('HTTP 403 for https://origin.warframe.com/PublicExport/index_en.txt.lzma')), true)
  assert.equal(isBlockedByOfficialServer(new Error('HTTP 500 for https://origin.warframe.com/x')), false)
  assert.equal(isBlockedByOfficialServer(new Error('fetch failed')), false)
})

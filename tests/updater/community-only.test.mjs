import test from 'node:test'
import assert from 'node:assert/strict'
import { communityOnlyItems } from '../../scripts/updater/community-only.mjs'

test('only visible item kinds missing from the official files are listed, sorted, once', () => {
  const official = new Set(['/a/known', '/b/known'])
  const tables = {
    ExportWeapons: [{ uniqueName: '/a/known' }, { uniqueName: '/a/old' }],
    ExportCustoms: { '/c/hair': {}, '/b/known': {} },
    ExportKeys: { '/k/quest': {} },
    ExportResources: [{ uniqueName: '/a/old' }],
  }
  assert.deepEqual(communityOnlyItems(tables, official), ['/a/old', '/c/hair'])
})

test('a missing table is skipped, not an error', () => {
  assert.deepEqual(communityOnlyItems({}, new Set()), [])
})

test('an entry whose name exists officially under another id is not listed', () => {
  const tables = { ExportUpgrades: [{ uniqueName: '/old/Maglev', name: '/Lang/Maglev' }, { uniqueName: '/old/Other', name: '/Lang/Other' }] }
  const out = communityOnlyItems(tables, new Set(), { officialNames: new Set(['maglev']), dict: { '/Lang/Maglev': 'Maglev', '/Lang/Other': 'Other' } })
  assert.deepEqual(out, ['/old/Other'])
})

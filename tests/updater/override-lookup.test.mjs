import test from 'node:test'
import assert from 'node:assert/strict'
import { overrideTextFor } from '../../src/lib/overrideLookup.js'

const ov = {
  mods: { Serration: 'by name', '/Lotus/M/Hornet': 'by path' },
  components: { '/Lotus/C/Part': 'comp path', 'Soma|Blueprint': 'soma bp', Grimoire: 'comp name' },
}

test('a note kept under the permanent path is found, and so is one kept under the name', () => {
  assert.equal(overrideTextFor(ov, { dropIndexKey: '/Lotus/M/Hornet', displayName: 'Hornet Strike' }), 'by path')
  assert.equal(overrideTextFor(ov, { dropIndexKey: '/Lotus/M/Serration', displayName: 'Serration' }), 'by name')
  assert.equal(overrideTextFor(ov, { dropIndexKey: '/Lotus/C/Part', displayName: 'Anything' }), 'comp path')
  assert.equal(overrideTextFor(ov, { dropIndexKey: '/Lotus/X/Soma', displayName: 'Soma' }), 'soma bp')
  assert.equal(overrideTextFor(ov, { dropIndexKey: '/Lotus/X/Grimoire', displayName: 'Grimoire' }), 'comp name')
})

test('the old order is kept: a mod note by name beats a component note by path; resources get none; missing is null', () => {
  const both = { mods: { Foo: 'mod' }, components: { '/Lotus/F': 'comp' } }
  assert.equal(overrideTextFor(both, { dropIndexKey: '/Lotus/F', displayName: 'Foo' }), 'mod')
  assert.equal(overrideTextFor(ov, { dropIndexKey: '/Lotus/C/Part', displayName: 'x', resourceRoute: true }), null)
  assert.equal(overrideTextFor(ov, { dropIndexKey: '/Lotus/none', displayName: 'none' }), undefined)
  assert.equal(overrideTextFor(null, { dropIndexKey: 'a', displayName: 'b' }), undefined)
})

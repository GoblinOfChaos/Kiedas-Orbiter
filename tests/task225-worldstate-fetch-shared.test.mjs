import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fetchOfficialWorldstate, WORLDSTATE_URL } from '../src/lib/worldstateFetch.js'

test('retries once and parses', async () => {
  let n = 0
  const invoke = async (cmd, args) => { n++; assert.equal(cmd, 'fetch_url'); assert.equal(args.url, WORLDSTATE_URL); if (n === 1) throw new Error('x'); return '{"a":1}' }
  assert.deepEqual(await fetchOfficialWorldstate(invoke), { a: 1 })
  assert.equal(n, 2)
})
test('returns null when both tries fail', async () => {
  assert.equal(await fetchOfficialWorldstate(async () => { throw new Error('x') }), null)
})
test('both windows use the shared download, not their own', () => {
  for (const f of ['MonitoringContext', 'MirroredMonitoringProvider']) {
    const s = readFileSync(new URL('../src/contexts/' + f + '.jsx', import.meta.url), 'utf8')
    assert.match(s, /fetchOfficialWorldstate\(invoke\)/)
    assert.doesNotMatch(s, /OFFICIAL_API|ORACLE_API/)
  }
})

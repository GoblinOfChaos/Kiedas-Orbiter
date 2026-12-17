import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { register } from 'node:module'

register('data:text/javascript,export%20function%20resolve(specifier,context,next){if((specifier.startsWith(%22./%22)||specifier.startsWith(%22../%22))&&!/\\.([cm]?js|json)$/.test(specifier)){return%20next(specifier%2B%22.js%22,context);}return%20next(specifier,context);}', import.meta.url)
const { parseWorldstateWithProgress } = await import('../src/lib/worldstateWithProgress.js')
const { parseWorldstate } = await import('../src/lib/worldstateParser.js')

const args = { dict: {}, suppDict: {}, ERg: {}, EC: {}, EI: {}, nameToImage: {}, uniqueNameToName: {}, ES: {}, ENWRawRewards: {}, ExportImages: {}, archimedeaMap: {}, descendiaDesc: {}, locale: 'en' }
const ws = { Time: 1, Events: [], Alerts: [], Invasions: [], ActiveMissions: [], Tmp: '{}' }
const inv = { ChallengeProgress: [{ Name: 'A', Progress: 3 }, { Name: 'B', Progress: 'x' }, { Progress: 1 }] }

test('shared step gives the same result as parsing directly with the same progress map', () => {
  const direct = parseWorldstate(ws, { ...args, challengeProgress: new Map([['A', 3]]) })
  assert.deepEqual(parseWorldstateWithProgress(ws, inv, args), direct)
})

test('missing or odd inventory is fine', () => {
  const direct = parseWorldstate(ws, { ...args, challengeProgress: new Map() })
  assert.deepEqual(parseWorldstateWithProgress(ws, null, args), direct)
  assert.deepEqual(parseWorldstateWithProgress(ws, { ChallengeProgress: 5 }, args), direct)
})

test('both windows use the shared step', () => {
  for (const f of ['src/contexts/MonitoringContext.jsx', 'src/contexts/MirroredMonitoringProvider.jsx']) {
    const s = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')
    assert.match(s, /parseWorldstateWithProgress\(ws, rawInventoryRef\.current/)
    assert.doesNotMatch(s, /new Map\(\)\n\s+if \(Array\.isArray\(rawInventoryRef/)
  }
})

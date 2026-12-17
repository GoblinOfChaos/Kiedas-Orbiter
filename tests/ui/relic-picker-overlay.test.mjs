import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const overlayPath = path.join(root, 'src/components/overlays/RelicPickerOverlay.jsx')
const localeDir = path.join(root, 'src/lib/i18n')

test('relic picker localizes missing-part counts without translating canonical relic identifiers', () => {
  const source = fs.readFileSync(overlayPath, 'utf8')
  assert.match(source, /relic_picker\.parts_\$\{row\.missing\.count === 1 \? 'one' : 'other'\}/)
  assert.match(source, /<span className="text-sm font-black self-center"[^>]*>\s*\{row\.era\}/)
  assert.match(source, /\{item \? item\.name : '—'\}/)

  for (const file of fs.readdirSync(localeDir).filter((name) => name.endsWith('.json'))) {
    const locale = JSON.parse(fs.readFileSync(path.join(localeDir, file), 'utf8'))
    assert.equal(typeof locale.ui?.['relic_picker.parts_one'], 'string', `${file} is missing singular part translation`)
    assert.equal(typeof locale.ui?.['relic_picker.parts_other'], 'string', `${file} is missing plural part translation`)
  }
})

test('the flat Top Ducat / Top Plat / Top Need lists are gone (TASK-120)', () => {
  const source = fs.readFileSync(overlayPath, 'utf8')
  const monitoring = fs.readFileSync(path.join(root, 'src/contexts/MonitoringContext.jsx'), 'utf8')
  assert.doesNotMatch(source, /top_ducat_ev|top_plat_ev|top_need_ev|function Column|ducat_top|need_top/)
  assert.doesNotMatch(monitoring, /ducat_top|plat_top|need_top|knownSingleEra/)
  assert.match(source, /resize_overlay_window/)
  assert.match(source, /knownEraContainerRef\.current\.scrollHeight/)
})

function sizingHarness(relics, measuredHeight = 475.2, mounted = true) {
  const source = fs.readFileSync(overlayPath, 'utf8')
  const effect = source.match(/useEffect\(\(\) => \{\n    if \(!relics[\s\S]*?\n  \}, \[relics\]\)/)?.[0]
  assert.ok(effect, 'the picker must size its window when its recommendations change')
  const calls = []
  const frames = new Map()
  const cancelled = []
  let cleanup
  vm.runInNewContext(effect, {
    relics,
    knownEraContainerRef: { current: mounted ? { scrollHeight: measuredHeight } : null },
    useEffect: (callback) => { cleanup = callback() },
    invoke: (command, args) => { calls.push({ command, ...args }); return Promise.resolve() },
    requestAnimationFrame: (callback) => { frames.set(1, callback); return 1 },
    cancelAnimationFrame: (id) => { cancelled.push(id); frames.delete(id) },
    console,
  })
  return { calls, frames, cancelled, cleanup }
}

test('all-era picker sizes its window to the whole measured content', () => {
  for (const height of [475.2, 720, 260]) {
    const harness = sizingHarness({ by_era: [{}, {}, {}, {}, {}] }, height)
    assert.equal(harness.frames.size, 1, 'all-era recommendations must schedule a size adjustment')
    assert.equal(harness.calls.length, 0, 'measure after the content has been placed')
    harness.frames.get(1)()
    assert.deepEqual(harness.calls, [{
      command: 'resize_overlay_window', label: 'overlay-relic-picker', width: 620, height: Math.ceil(height),
    }])
    harness.cleanup()
    assert.deepEqual(harness.cancelled, [1])
  }
})

test('the picker measures a naturally sized outer container', () => {
  const source = fs.readFileSync(overlayPath, 'utf8')
  assert.match(source, /<div ref=\{knownEraContainerRef\} className="w-full min-h-0 bg-zinc-900 flex flex-col">/)
  assert.doesNotMatch(source, /flex-1 flex items-center justify-center p-4/)
})

test('minimum height, empty content and pending-frame cancellation still work', () => {
  const minimum = sizingHarness({ by_era: [{}] }, 0)
  minimum.frames.get(1)()
  assert.equal(minimum.calls[0].height, 40)
  for (const harness of [sizingHarness(null), sizingHarness({ by_era: [{}] }, 475, false)]) {
    assert.equal(harness.frames.size, 0)
    assert.equal(harness.calls.length, 0)
  }
  const pending = sizingHarness({ by_era: [{}] })
  assert.equal(pending.frames.size, 1)
  pending.cleanup()
  assert.equal(pending.frames.size, 0)
  assert.equal(pending.calls.length, 0)
})

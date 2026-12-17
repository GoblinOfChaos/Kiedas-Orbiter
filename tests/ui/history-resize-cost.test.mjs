// TASK-6: History stutter while the window WIDTH changes.
//
// Cause (src/screens/History.jsx):
//   History renders its multi-series chart through a recharts
//   ResponsiveContainer (around line 133). That container measures its own
//   width with a ResizeObserver whose callback calls React setState
//   synchronously on every observation. A window drag therefore re-renders the
//   whole AreaChart (up to 500 points per active series, monotone curve
//   generation, axis tick derivation) once per width step - the 28 ms frames
//   and 50 ms+ stalls from the hidden-screen test. A height-only window
//   change does not reach the chart because its wrapper is pinned to a fixed
//   320 px height (line ~132), which matches the measured 14 ms/no stalls.
//   Nothing else on the screen is width-reactive in React: the Scrubber and
//   the range bar are percentage-positioned CSS, they reflow without
//   re-rendering.
//
// Fix: pass recharts' own `debounce` prop (milliseconds) to the
// ResponsiveContainer, so its ResizeObserver callback is throttled
// (trailing-only). The chart redraws at most once per debounce window during
// a drag and settles at the final size right afterwards; what the screen
// shows at 1400/1100/900 px at rest is unchanged.
//
// These tests prove the wiring on both sides:
//   - the History chart's ResponsiveContainer carries the debounce prop;
//   - the installed recharts honors it (its size-detector wraps the
//     ResizeObserver callback in a leading:false/trailing:true throttle when
//     debounce > 0), verified against an inlined recharts build;
//   - a ResponsiveContainer with the prop still server-renders.
// Real frame times cannot be measured here (no browser); the owner
// re-measures with the hidden-screen harness.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToString } from 'react-dom/server'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('the History chart container reacts to width changes through a debounce', () => {
  const source = fs.readFileSync(path.join(root, 'src/screens/History.jsx'), 'utf8')
  const tag = source.match(/<ResponsiveContainer[^>]*>/)
  assert.ok(tag, 'ResponsiveContainer not found in src/screens/History.jsx')
  const m = tag[0].match(/\bdebounce=\{(\d+)\}/)
  assert.ok(m, 'ResponsiveContainer must carry a numeric debounce prop (milliseconds)')
  const ms = Number(m[1])
  // TASK-6-HISTORY2: after the first fix (debounce 150) a width drag still
  // triggered the one or two remaining chart re-draws per seconds-long drag,
  // each ~80 ms of recharts re-layout (up to 500 points per active series).
  // The throttle is trailing-only (asserted against the inlined recharts
  // bundle below), so the redraw rate during a drag is 1/debounce; 250 ms
  // (the card's cap) cuts that rate by ~40% versus 150 ms and still settles
  // at the final width promptly, with no change to the chart at rest.
  assert.ok(ms >= 200 && ms <= 250,
    `debounce window of ${ms} ms must keep per-drag chart re-draws rare (>= 200 ms) while still settling promptly (<= 250 ms)`)
  // The fluid width-driven layout itself must stay untouched.
  assert.match(tag[0], /width="100%"/)
  // The chart wrapper stays height-pinned, so height-only window changes
  // still never reach the chart (matches the measured 14 ms on height-only).
  const wrapper = source.match(/<div className="w-full" style=\{\{ height: 320 \}\}>/)
  assert.ok(wrapper, 'chart wrapper must keep its fixed 320 px height')
  // The series' draw-in animation must stay off: recharts animates when the
  // size or data changes, so toggling this back on turns each throttled
  // re-draw during a width drag into a frame-after-frame animation.
  const areaProps = [...source.matchAll(/<(Area|Line)\b([\s\S]*?)\/>/g)].map(m => m[2])
  assert.ok(areaProps.length > 0, 'the History chart must render at least one series')
  for (const props of areaProps) {
    assert.match(props, /\bisAnimationActive=\{false\}/, 'every series must set isAnimationActive={false}')
    assert.match(props, /\bdot=\{false\}/, 'every series must set dot={false}')
  }
})

test('the installed recharts throttles its ResizeObserver callback when debounce > 0', async () => {
  const viteRequire = createRequire(createRequire(import.meta.url).resolve('vite'))
  const { build } = viteRequire('esbuild')
  const result = await build({
    entryPoints: [path.join(root, 'tests/ui/history-resize-entry.mjs')],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    loader: { '.css': 'empty' },
    // Inline recharts itself (so the installed implementation can be read
    // back) but share the test's own react/react-dom copies.
    external: ['react', 'react-dom', 'react-dom/server'],
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const cacheDir = path.join(root, 'tests/.cache/history-resize-ssr')
  fs.mkdirSync(cacheDir, { recursive: true })
  const output = path.join(cacheDir, 'rc-bundle.cjs')
  fs.writeFileSync(output, result.outputFiles[0].text)
  const bundled = fs.readFileSync(output, 'utf8')

  // recharts 3.10.1 ResponsiveContainerOpts: `debounce` is a named prop of
  // the size detector, not an unknown prop that leaks to the wrapper div.
  assert.match(bundled, /_ref2\$debounce = _ref2\.debounce, debounce = _ref2\$debounce === void 0 \? /,
    'the installed recharts must consume debounce as a real prop of its size detector')

  // When debounce > 0 the ResizeObserver callback goes through a throttle
  // with trailing firing (the container settles at the final width still).
  assert.match(bundled, /if \(debounce > 0\) {\s*callback = [^;]*throttle[^;]*\(callback, debounce, {[^}]*trailing: true[^}]*}\)/s,
    'the ResizeObserver callback must be throttled by the debounce prop when debounce > 0')

  // And SSR with the prop still renders (no client-only behaviour broken).
  const rcRequire = createRequire(pathToFileURL(output))
  const recharts = rcRequire(output)
  const RC = recharts.ResponsiveContainer
  const html = renderToString(React.createElement(RC, { width: '100%', height: '100%', debounce: 150 }, React.createElement('div', null, 'chart')))
  assert.ok(html.includes('recharts-responsive-container'), 'container wrapper missing from SSR output')
})

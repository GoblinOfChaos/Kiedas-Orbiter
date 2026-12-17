// TASK-8 check: proves the AppImage glibc fix is in place at the source level.
// The old package bundled a third-party Warframe-Exporter-CLI binary (built against a
// newer glibc, reported as needing 2.43) and was packaged on a newer distro. The fix:
//   1) stop bundling the exporter (no externalBin / no bundle resources in tauri.conf.json)
//   2) build/package the preview AppImage on Ubuntu 22.04 (glibc 2.35) via the kiedas-orbiter
//      distrobox, and run CI tests on ubuntu-22.04.
// This test FAILS if the exporter is bundled again or the build/test base moves off 22.04.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const config = JSON.parse(read('src-tauri/tauri.conf.json'))

test('tauri.conf.json bundles no external binary (Warframe-Exporter-CLI removed)', () => {
  assert.equal(config.app.externalBin ?? null, null, 'app.externalBin must be empty: the exporter must not ship')
  const bundle = config.bundle
  assert.ok(!('resources' in bundle) || (Array.isArray(bundle.resources) && bundle.resources.length === 0),
    'bundle.resources must not list extra binaries')
  assert.ok(bundle.targets.includes('appimage'), 'appimage target still configured')
})

test('no exporter binary or reference remains under src-tauri (outside bundled game data)', () => {
  const hits = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'data') continue // bundled game exports are data, not binaries
        walk(full)
      } else if (/exporter/i.test(entry.name)) hits.push(full)
      else if (/\.(json|toml|rs|js|ts|sh)$/.test(entry.name)) {
        const text = read(full)
        if (/warframe[-_]?exporter/i.test(text)) hits.push(full)
      }
    }
  }
  walk('src-tauri')
  assert.deepEqual(hits, [], 'exporter references found: ' + hits.join(', '))
})

test('CI test jobs run on ubuntu-22.04 (glibc 2.35), so tests exercise the oldest supported glibc', () => {
  const ci = read('.github/workflows/ci.yml')
  const runners = [...ci.matchAll(/runs-on:\s*(\S+)/g)].map((m) => m[1])
  assert.ok(runners.length > 0, 'no runners found in ci.yml')
  for (const r of runners) assert.equal(r, 'ubuntu-22.04', 'ci job runs on ' + r + ', expected ubuntu-22.04')
})

test('build/test recipes run inside the kiedas-orbiter Ubuntu 22.04 box, not on the host', () => {
  const rebuild = read('scripts/rebuild-appimage.sh')
  assert.match(rebuild, /distrobox enter kiedas-orbiter/, 'rebuild script must run inside the kiedas-orbiter distrobox')
  const rustTests = read('scripts/headless/rust-tests.sh')
  assert.match(rustTests, /distrobox enter kiedas-orbiter/, 'rust tests must run inside the kiedas-orbiter box')
  const buildInBox = read('scripts/headless/kwin-capture/build-in-box.sh')
  assert.match(buildInBox, /Ubuntu 22\.04/, 'the kiedas-orbiter box is documented as Ubuntu 22.04 (glibc 2.35)')
})

test('preview AppImage build path exists and still targets appimage (fix did not drop Linux packaging)', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.scripts['build:appimage']?.includes('appimage'), 'build:appimage script missing')
  assert.ok(pkg.scripts['preview:build'], 'preview:build script missing')
})

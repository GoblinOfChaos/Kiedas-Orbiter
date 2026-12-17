import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Source checks only: these cannot measure an installed AppImage's GLIBC
// requirements or prove that it starts on Ubuntu 22.04. Never launch the app.
const root = new URL('../../', import.meta.url)
const read = (file) => readFileSync(new URL(file, root), 'utf8')
const config = (name) => JSON.parse(read(`src-tauri/${name}`))

// Match the config layering already exercised by tests/security/appstream.test.mjs.
function merge(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch
  const result = { ...target }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key]
    else result[key] = merge(result[key], value)
  }
  return result
}

const base = config('tauri.conf.json')
const linux = config('tauri.linux.conf.json')
const stable = merge(base, linux)
const preview = merge(stable, config('tauri.preview.conf.json'))

function excludesExporter(bundle) {
  assert.ok(bundle?.active, 'Packaging must be active')
  assert.ok(bundle.targets.includes('appimage'), 'Must check an AppImage configuration')
  // Check resource sources and destinations as well as sidecar executables.
  // Broad data globs could silently reintroduce the old data/bin payload.
  const paths = [
    ...(bundle.externalBin ?? []),
    ...(Array.isArray(bundle.resources)
      ? bundle.resources
      : Object.entries(bundle.resources ?? {}).flat()),
    ...Object.entries(bundle.linux?.appimage?.files ?? {}).flat(),
  ].filter((entry) => typeof entry === 'string')
  for (const entry of paths) {
    const normalized = entry.replaceAll('\\', '/').replace(/^\.\//, '')
    assert.doesNotMatch(normalized, /warframe[-_ ]?exporter/i,
      `The removed third-party exporter must not be packaged: ${entry}`)
    assert.doesNotMatch(normalized, /(^|\/)data\/bin(?:\/|$)/i,
      `The old exporter directory must not be packaged: ${entry}`)
    assert.doesNotMatch(normalized, /^data\/(?:\*|\*\*|\*\*\/\*)$/,
      `A broad data glob could package the old exporter: ${entry}`)
  }
}

test('Stable and Preview Linux packaging exclude the removed exporter', () => {
  excludesExporter(stable.bundle)
  excludesExporter(preview.bundle)
})

test('the exporter check rejects restoring the removed packaging entries', () => {
  // Change copies in memory only; never change the application's files.
  for (const addition of [
    { externalBin: ['data/bin/Warframe-Exporter-CLI'] },
    { resources: ['data/bin/Warframe-Exporter-CLI'] },
    { resources: ['data/**/*'] },
    { linux: { appimage: { files: { 'usr/bin/Warframe-Exporter-CLI': 'data/bin/Warframe-Exporter-CLI' } } } },
  ]) {
    assert.throws(() => excludesExporter(merge(stable.bundle, addition)),
      { code: 'ERR_ASSERTION' })
  }
})

for (const file of ['release.yml', 'preview-release.yml']) {
  test(`${file}: Linux release builds select Ubuntu 22.04 (source check only)`, () => {
    const workflow = read(`.github/workflows/${file}`)
    assert.match(workflow, /^\s*runs-on:\s*\$\{\{\s*matrix\.platform\s*\}\}/m,
      'The release job must actually use the platform selection being checked')
    assert.match(workflow, /^\s*uses:\s*tauri-apps\/tauri-action@/m,
      'The checked workflow must build the packaged app')
    // Read active platform declarations, not comments, dependency steps or docs.
    // Covers the inline matrix in release.yml and include entries in Preview.
    const platforms = [...workflow.matchAll(/^\s*(?:-\s*)?platform:\s*([^\r\n#]+)/gm)]
      .flatMap((match) => match[1].match(/\bubuntu-[\w.-]+\b/g) ?? [])
    assert.deepEqual(platforms, ['ubuntu-22.04'],
      `${file} must build Linux releases on Ubuntu 22.04; found ${platforms.join(', ') || 'no Ubuntu platform'}. This does not measure the installed AppImage.`)
  })
}

test('installed AppImage and all bundled libraries require GLIBC <= 2.35 and start on Ubuntu 22.04', {
  skip: 'Not proven: no packaged artifact in this job copy; installed AppImage is outside the allowed files, and launching the app is forbidden.',
}, () => {})

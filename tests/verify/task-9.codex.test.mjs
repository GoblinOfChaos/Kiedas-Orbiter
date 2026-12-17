import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const source = (file) => new URL(`../../${file}`, import.meta.url)
const read = (file) => fs.readFileSync(source(file), 'utf8')
const json = (file) => JSON.parse(read(file))
const previewId = 'com.jacob.kiedasorbiter.preview'
const metainfo = `linux/${previewId}.metainfo.xml`
const destination = `usr/share/metainfo/${previewId}.metainfo.xml`

// Match the config merge used by the existing AppStream test: null deletes a key.
function merge(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch
  const result = { ...target }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key]
    else result[key] = merge(result[key], value)
  }
  return result
}

const config = merge(merge(json('src-tauri/tauri.conf.json'), json('src-tauri/tauri.linux.conf.json')), json('src-tauri/tauri.preview.conf.json'))

test('TASK-9: Preview packaging includes the matching app description file', () => {
  assert.equal(config.identifier, previewId)
  assert.ok(config.bundle.targets.includes('appimage'))
  const files = config.bundle.linux.appimage.files
  assert.equal(files[destination], metainfo, 'Preview AppImage must include its app description in usr/share/metainfo')
  assert.deepEqual(Object.keys(files).filter((file) => file.endsWith('.metainfo.xml')), [destination], 'Preview must not ship the Stable app description')

  const xml = read(`src-tauri/${files[destination]}`)
  assert.ok(xml.includes(`<id>${config.identifier}</id>`))
  assert.ok(xml.includes(`<name>${config.productName}</name>`))
  assert.match(xml, /<description>\s*<p>[^<]+<\/p>\s*<\/description>/)
  const desktopName = xml.match(/<launchable type="desktop-id">([^<]+)<\/launchable>/)?.[1].replaceAll('&apos;', "'")
  assert.equal(desktopName, `${config.productName}.desktop`)
  assert.ok(xml.includes(`<binary>${config.mainBinaryName}</binary>`))
})

test('TASK-9: the app description, package and manual desktop entry agree on Utility', () => {
  const xml = read(`src-tauri/${metainfo}`)
  assert.equal(config.bundle.category, 'Utility')
  assert.match(xml, /<categories>\s*<category>Utility<\/category>\s*<\/categories>/)
  assert.match(read('scripts/rebuild-appimage.sh'), /^Categories=Utility;\r?$/m)
})

test('TASK-9: AppStream validates the Preview description offline without warnings', (t) => {
  // This validates the source file, not the contents of an installed AppImage.
  // Do not silently skip when the validator is missing: that would prove nothing.
  const result = spawnSync('appstreamcli', ['validate', '--no-net', fileURLToPath(source(`src-tauri/${metainfo}`))], {
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, LC_ALL: 'C' },
  })
  assert.ifError(result.error)
  const output = `${result.stdout || ''}${result.stderr || ''}`
  t.diagnostic(output.trim())
  assert.equal(result.status, 0, output)
  assert.doesNotMatch(output, /^(?:E|W):/m, output)
})

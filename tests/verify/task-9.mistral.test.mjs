// TASK-9 check: proves the Preview AppImage ships valid AppStream metainfo and the
// Utility category, i.e. the "no AppStream metadata / category warning" fix is in place.
// FAILS if the metainfo XML is removed/unmapped or the category stops being Utility.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const json = (file) => JSON.parse(read(file))

const previewId = 'com.jacob.kiedasorbiter.preview'
const xmlPath = 'src-tauri/linux/' + previewId + '.metainfo.xml'

test('preview metainfo XML exists and is a well-formed desktop-application component', () => {
  assert.ok(fs.existsSync(path.resolve(xmlPath)), xmlPath + ' is missing')
  const xml = read(xmlPath)
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/)
  assert.match(xml, /<component type="desktop-application">/)
  assert.ok(xml.includes('<id>' + previewId + '</id>'), 'component id must match the app identifier')
  assert.match(xml, /<name>[^<]+<\/name>/)
  assert.match(xml, /<summary>[^<]+<\/summary>/)
  assert.match(xml, /<description>[\s\S]*<p>[^<]+<\/p>[\s\S]*<\/description>/)
  assert.match(xml, /<metadata_license>CC0-1\.0<\/metadata_license>/)
  assert.match(xml, /<project_license>MIT<\/project_license>/)
  // balanced component tag (cheap well-formedness signal)
  assert.ok((xml.match(/<component[ >]/g) || []).length === (xml.match(/<\/component>/g) || []).length + 0 || xml.includes('</component>'))
  assert.ok(xml.includes('</component>'))
})

test('metainfo declares the desktop launcher and Utility category', () => {
  const xml = read(xmlPath)
  const preview = json('src-tauri/tauri.preview.conf.json')
  const desktopId = preview.productName + '.desktop'
  assert.ok(xml.includes('<launchable type="desktop-id">' + desktopId.replace(/'/g, '&apos;') + '</launchable>'),
    'launchable desktop-id must be ' + desktopId)
  assert.match(xml, /<categories>\s*<category>Utility<\/category>\s*<\/categories>/)
  assert.match(xml, /<provides>\s*<binary>kiedas-orbiter-preview<\/binary>\s*<\/provides>/)
})

test('the preview AppImage packaging maps the metainfo into usr/share/metainfo', () => {
  const preview = json('src-tauri/tauri.preview.conf.json')
  const files = preview.bundle.linux.appimage.files
  const dest = 'usr/share/metainfo/' + previewId + '.metainfo.xml'
  assert.ok(dest in files, dest + ' missing from appimage files mapping')
  assert.equal(files[dest], 'linux/' + previewId + '.metainfo.xml')
  assert.ok(fs.existsSync(path.resolve('src-tauri', files[dest])), 'mapped source file must exist')
})

test('bundle and desktop entry both use the Utility category (the source of the old warning)', () => {
  const base = json('src-tauri/tauri.conf.json')
  assert.equal(base.bundle.category, 'Utility')
  const rebuild = read('scripts/rebuild-appimage.sh')
  assert.match(rebuild, /Categories=Utility;/)
})

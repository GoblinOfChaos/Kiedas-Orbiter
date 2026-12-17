import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { SUPPLEMENT_FILES, COSMETIC_ADDITIONS_FILE, loadSupplementFiles } from '../src/lib/supplementFiles.js'

const enc = (o) => Array.from(new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)))
const dataDir = new URL('../src-tauri/data/assets/data/', import.meta.url)

test('every listed file sets its key, and the cosmetic additions come back', async () => {
  const exports = {}
  const reader = async (rel) => enc({ file: rel })
  const cosmetic = await loadSupplementFiles(exports, reader)
  assert.deepEqual(cosmetic, { file: `data/assets/data/${COSMETIC_ADDITIONS_FILE}` })
  for (const [file, key] of SUPPLEMENT_FILES) assert.deepEqual(exports[key], { file: `data/assets/data/${file}` })
})

test('a missing file or a broken file is skipped on its own and the rest still load', async () => {
  const exports = {}
  const reader = async (rel) => {
    if (rel.endsWith('mod-icon-map.json')) throw new Error('missing')
    if (rel.endsWith('peely-pix-map.json')) return enc('{ not json')
    if (rel.endsWith('wiki-baro-acquisition.json')) return null
    return enc({ ok: 1 })
  }
  const cosmetic = await loadSupplementFiles(exports, reader)
  assert.deepEqual(cosmetic, { ok: 1 })
  assert.equal('ModIconMap' in exports, false)
  assert.equal('PeelyPixMap' in exports, false)
  assert.equal('WikiBaroAcquisition' in exports, false)
  assert.deepEqual(exports.AcquisitionItems, { ok: 1 })
})

test('the real data files in the app all exist, so the list has no typos', () => {
  for (const [file] of [...SUPPLEMENT_FILES, [COSMETIC_ADDITIONS_FILE]]) {
    assert.ok(fs.existsSync(new URL(file, dataDir)), `${file} missing`)
  }
})

test('both windows use the shared loader and no longer list the files themselves', () => {
  for (const f of ['src/contexts/MonitoringContext.jsx', 'src/contexts/MirroredMonitoringProvider.jsx']) {
    const s = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')
    assert.match(s, /loadSupplementFiles\(exports/)
    assert.doesNotMatch(s, /wiki-vendors-acquisition\.json/)
    assert.doesNotMatch(s, /peely-pix-map\.json/)
  }
})

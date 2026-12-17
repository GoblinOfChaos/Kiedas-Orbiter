#!/usr/bin/env node
// Freeze a complete sample of the official data files.
//   node scripts/updater/freeze-sample.mjs --live --out DIR
//   node scripts/updater/freeze-sample.mjs --from-cache CACHE_DIR --out DIR
// --from-cache reads index_en.txt from CACHE_DIR and the files it names,
// stored under the index line itself (as scripts/de-export/de-export.mjs saves them).
// A saved copy may lack a file the official site no longer serves: with
// --allow-missing those lines are left out and listed in snapshot.json "missing".
// Live downloads never allow gaps.
import { access, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { download, fetchLiveIndexText, listIndex, takeSnapshot } from './official-snapshot.mjs'

const args = process.argv.slice(2)
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const outDir = arg('--out')
const cacheDir = arg('--from-cache')
if (!outDir || (!cacheDir && !args.includes('--live'))) {
  console.error('Usage: freeze-sample.mjs (--live | --from-cache DIR) --out DIR')
  process.exit(2)
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
let indexText, fetchBytes
const extra = {}
if (cacheDir) {
  indexText = await readFile(join(cacheDir, 'index_en.txt'), 'utf8')
  if (args.includes('--allow-missing')) {
    const missing = []
    for (const entry of listIndex(indexText)) {
      if (!(await access(join(cacheDir, entry.fileName)).then(() => true, () => false))) missing.push(entry.fileName)
    }
    indexText = indexText.split(/\r?\n/).filter(line => !missing.includes(line.trim())).join('\n')
    extra.missing = missing
    for (const m of missing) console.log(`  missing from the saved copy: ${m}`)
  }
  fetchBytes = async (url) => readFile(join(cacheDir, decodeURIComponent(url.split('/').pop())))
} else {
  indexText = await fetchLiveIndexText()
  fetchBytes = async (url) => { await sleep(1000); return download(url) } // one request a second
}
const snapshot = await takeSnapshot({ outDir: resolve(outDir), indexText, fetchBytes, takenAt: new Date().toISOString(), extra })
console.log(`${snapshot.files.length} files saved to ${resolve(outDir)}`)
for (const f of snapshot.files) console.log(`  ${f.category}${f.locale ? '_' + f.locale : ''} ${f.bytes} bytes`)

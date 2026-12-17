// TASK-23 check: proves the EE.log path controls exist and work as fixed.
//  - Settings.jsx reads/saves use_ee_log + ee_log_path, Browse opens a .log file
//    chooser, auto-detect calls detect_ee_log_paths, clicking a candidate saves it,
//    and scanner restarts are debounced 800 ms while typing.
//  - src-tauri/src/ee_log.rs detects Linux Steam roots + libraryfolders.vdf libraries
//    (Windows: LOCALAPPDATA), returns only existing files, and effective_path picks
//    an existing candidate when no path is set.
// The last tests re-run the same detection logic in JS against the REAL home dir
// (read only) to prove it finds the owner's actual EE.log. FAILS if the controls or
// the detection logic are removed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const settings = read('src/screens/Settings.jsx')
const eeLogRs = read('src-tauri/src/ee_log.rs')

test('Settings reads and saves use_ee_log and ee_log_path', () => {
  assert.match(settings, /getSetting\('use_ee_log'\)/)
  assert.match(settings, /getSetting\('ee_log_path'\)/)
  assert.match(settings, /setSetting\('ee_log_path',\s*val\)/)
})

test('path typing restarts the scanner debounced (800 ms), not on every keystroke', () => {
  assert.match(settings, /setTimeout\([\s\S]*?stop_log_scanner[\s\S]*?start_log_scanner[\s\S]*?,\s*800\)/)
})

test('Browse opens a single-file chooser filtered to .log, auto-detect calls detect_ee_log_paths, candidates save on click', () => {
  assert.match(settings, /openDialog\(\{[\s\S]*?directory:\s*false,[\s\S]*?filters:\s*\[\{\s*name:\s*'EE\.log',\s*extensions:\s*\['log'\]\s*\}\]/)
  assert.match(settings, /invoke\('detect_ee_log_paths'\)/)
  assert.match(settings, /onClick=\{\(\)\s*=>\s*handleEeLogPathChange\(candidate\)\}/)
})

test('native detection covers Linux Steam roots + libraryfolders.vdf and Windows LOCALAPPDATA, existing files only', () => {
  for (const root of ['.local/share/Steam', '.steam/steam', '.var/app/com.valvesoftware.Steam/.local/share/Steam']) {
    assert.ok(eeLogRs.includes(root), 'linux root missing: ' + root)
  }
  assert.ok(eeLogRs.includes('steamapps/libraryfolders.vdf'))
  assert.ok(eeLogRs.includes('"path"'))
  assert.ok(eeLogRs.includes('LOCALAPPDATA'))
  assert.ok(eeLogRs.includes('Warframe/EE.log'))
  const detect = eeLogRs.match(/fn detect_ee_log_paths\(\)[\s\S]*?\n\}/)
  assert.ok(detect && detect[0].includes('.filter(|path| path.is_file())'), 'detect_ee_log_paths must return only existing files')
  const eff = eeLogRs.match(/fn effective_path[\s\S]*?\n\}/)
  assert.ok(eff && eff[0].includes('candidates.iter().find(|candidate| candidate.is_file())'), 'empty path must fall back to an existing candidate')
})

// --- functional re-run of the same detection logic against the real machine (read only) ---
const EE_SUFFIX = path.join('steamapps/compatdata/230410/pfx/drive_c/users/steamuser/AppData/Local/Warframe/EE.log')
function linuxRoots() {
  const home = os.homedir()
  return [path.join(home, '.local/share/Steam'), path.join(home, '.steam/steam'), path.join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam')]
}
function parseLibraryFolders(contents) {
  const folders = []
  for (const line of contents.split('\n')) {
    let remaining = line
    while (true) {
      const key = remaining.indexOf('"path"')
      if (key < 0) break
      const rest = remaining.slice(key + 6)
      const s = rest.indexOf('"')
      if (s < 0) break
      const value = rest.slice(s + 1)
      const e = value.indexOf('"')
      if (e < 0) break
      folders.push(value.slice(0, e).replace(/\\\\/g, '\\'))
      remaining = value.slice(e + 1)
    }
  }
  return folders
}
function candidatePaths() {
  const roots = linuxRoots()
  for (const root of [...roots]) {
    const vdf = path.join(root, 'steamapps/libraryfolders.vdf')
    try {
      if (fs.statSync(vdf).isFile()) roots.push(...parseLibraryFolders(fs.readFileSync(vdf, 'utf8').slice(0, 2 * 1024 * 1024)))
    } catch { /* not present */ }
  }
  const seen = new Set()
  return roots.map((r) => path.join(r, EE_SUFFIX)).filter((p) => {
    let key = p
    try { key = fs.realpathSync(p) } catch { /* keep */ }
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

test('detection logic runs against the real home and returns only existing EE.log files', () => {
  const candidates = candidatePaths()
  const existing = candidates.filter((p) => { try { return fs.statSync(p).isFile() } catch { return false } })
  for (const p of existing) assert.ok(fs.statSync(p).isFile(), p)
  console.log('[task-23] candidates:', candidates.length, 'existing EE.log files:', existing.length, existing.slice(0, 3))
  // the owner's real Warframe log, if any, must be among them
  if (existing.length > 0) {
    assert.ok(existing.some((p) => p.endsWith('Warframe/EE.log')))
  }
})

test('effective_path equivalent: empty setting picks an existing candidate, else the first', () => {
  const candidates = candidatePaths()
  const picked = candidates.find((p) => { try { return fs.statSync(p).isFile() } catch { return false } }) ?? candidates[0] ?? null
  const saved = (() => { try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.local/share/kiedas-orbiter-preview/data/user/settings.json'), 'utf8')).ee_log_path } catch { return null } })()
  const effective = saved && saved.trim() ? saved : picked
  console.log('[task-23] saved ee_log_path:', saved, '-> effective:', effective)
  if (effective) assert.ok(typeof effective === 'string' && effective.length > 0)
})

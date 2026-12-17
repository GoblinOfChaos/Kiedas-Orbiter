// TASK-25 check: proves the Todo Tree fix in the project's real .vscode/settings.json
// (read only): the conflicting bare "todo-tree.ripgrep" key is gone, rg is pinned to
// /usr/bin/rg, ripgrepArgs carries --no-ignore-vcs, and the tag list is intact.
// The functional tests run the configured rg against the real repo to prove the search
// now covers .preview-work (previously skipped by VCS ignore rules). FAILS if the
// conflict returns or the --no-ignore-vcs arg is removed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const REPO = '/home/jedwards/kiedas-orbiter'
const settingsPath = path.join(REPO, '.vscode/settings.json')
const raw = fs.readFileSync(settingsPath, 'utf8')
const settings = JSON.parse(raw)

const TAGS = ['TODO', 'FIXME', 'BUG', 'DEPRECATED', 'AUDIT', 'MANIFEST_AUDIT']

function rgFiles(cwd, extraArgs) {
  const pattern = '\\b(' + TAGS.join('|') + ')\\b'
  try {
    const out = execFileSync('/usr/bin/rg', [...extraArgs, '-l', '--no-messages', pattern, '.'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return out.split('\n').filter(Boolean)
  } catch (e) {
    if (e.status === 1) return []
    throw e
  }
}

test('no conflicting bare "todo-tree.ripgrep" key remains (the recorded Insiders error)', () => {
  assert.ok(!('todo-tree.ripgrep' in settings), 'bare todo-tree.ripgrep key is back')
  assert.ok(!/"todo-tree\.ripgrep"\s*:/.test(raw), 'raw settings still contain the conflicting key')
})

test('ripgrep is pinned to /usr/bin/rg and that binary exists', () => {
  assert.equal(settings['todo-tree.ripgrep.ripgrep'], '/usr/bin/rg')
  assert.ok(fs.existsSync('/usr/bin/rg'))
})

test('ripgrepArgs includes --no-ignore-vcs so .preview-work is searched', () => {
  const args = String(settings['todo-tree.ripgrep.ripgrepArgs'] || '')
  assert.ok(args.split(/\s+/).includes('--no-ignore-vcs'), 'ripgrepArgs missing --no-ignore-vcs: ' + args)
})

test('the tag list still contains the six working tags', () => {
  const tags = settings['todo-tree.general.tags'] || []
  for (const t of TAGS) assert.ok(tags.includes(t), 'tag missing: ' + t)
})

test('functional: the configured rg finds tagged comments inside .preview-work', () => {
  const withFlag = rgFiles(path.join(REPO, '.preview-work'), ['--no-ignore-vcs'])
  console.log('[task-25] .preview-work files with tags (with --no-ignore-vcs):', withFlag.length)
  assert.ok(withFlag.length > 0, 'search with --no-ignore-vcs found nothing in .preview-work')
})

test('functional: --no-ignore-vcs materially widens .preview-work coverage vs default', () => {
  const without = rgFiles(path.join(REPO, '.preview-work'), [])
  const withFlag = rgFiles(path.join(REPO, '.preview-work'), ['--no-ignore-vcs'])
  console.log('[task-25] without flag:', without.length, 'with flag:', withFlag.length)
  assert.ok(withFlag.length >= without.length)
  assert.ok(withFlag.length > without.length, 'the flag should reveal VCS-ignored files; counts equal means it does nothing')
})

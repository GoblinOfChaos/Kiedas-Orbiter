import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertPublicSafe } from './gh-alert.mjs'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultRoot = () => process.env.WIKI_ROOT || path.resolve(appDir, '..', '..')
const read = file => {
  try { return fs.readFileSync(file, 'utf8') } catch (error) { if (error.code === 'ENOENT') return ''; throw error }
}
const files = (dir, pattern) => {
  try { return fs.readdirSync(dir).filter(name => pattern.test(name)).sort().map(name => read(path.join(dir, name))) }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
}
const safeName = value => !/[\/\\@\r\n]/.test(value) && !/\.(?:mjs|log)\b/i.test(value)
function names(items, limit) {
  const safe = [...new Set(items)].filter(safeName)
  return safe.slice(0, limit).join(', ') + (safe.length > limit ? `, and ${safe.length - limit} more named in the reports` : '')
}
function checkName(value) {
  return value.split(/[\/\\]/).pop().replace(/\.(?:mjs|log)$/i, '')
}

export function buildDailyRecord({ root = defaultRoot(), day = new Date().toISOString().slice(0, 10) } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) throw new Error('Invalid date.')
  const home = path.join(root, 'wiki_xml_export', 'update-home')
  const game = files(path.join(home, 'de-watch', 'reports'), new RegExp(`^de-${day}-\\d{6}\\.txt$`))
  const wiki = files(path.join(home, 'logs'), new RegExp(`^update-${day}-\\d{4}\\.log$`))
  const added = [], missing = [], shrunk = [], failures = [], refused = []
  let newCount = 0, missingCount = 0, shrinkCount = 0, omitted = false
  for (const report of game) {
    const count = report.match(/(\d+) new items?, (\d+) missing items?, (\d+) shrunken lists?/)
    if (count) { newCount = Math.max(newCount, +count[1]); missingCount = Math.max(missingCount, +count[2]); shrinkCount = Math.max(shrinkCount, +count[3]) }
    for (const line of report.split(/\r?\n/)) {
      if (line.startsWith('New item: ')) added.push(line.slice(10))
      if (line.startsWith('Missing item: ')) missing.push(line.slice(14))
      if (line.startsWith('List shrank: ')) shrunk.push(line.slice(13))
      if (/more items left out\./.test(line)) omitted = true
      if (/game (?:data )?check.*(?:could not run|failed)/i.test(line)) failures.push('The game data check could not run')
    }
  }
  let changed = 0, pageAdded = 0, lost = 0, applied = false
  const pages = [], extras = []
  for (const log of wiki) {
    const failed = [...log.matchAll(/^Check (.+?) FAILED after the update\./gm)].map(match => checkName(match[1]))
    failures.push(...failed.map(name => `${name} failed after the update`))
    const isRefused = /previous saved wiki was put back|\bRefused\b/i.test(log)
    if (isRefused) refused.push(failed.length ? `Wiki update refused because ${failed.join(', ')} failed` : 'Wiki update refused')
    if (isRefused || !log.includes('All checks and audit passed, so the new saved wiki is now live.')) continue
    applied = true
    const count = log.match(/(\d+) pages? changed, (\d+) added, (\d+) lost\./)
    if (count) { changed += +count[1]; pageAdded += +count[2]; lost += +count[3] }
    for (const match of log.matchAll(/^Pages (?:changed|added|lost) \(up to 200 listed\): (.+)$/gm)) pages.push(...match[1].split(', ').map(s => s.trim()))
    for (const match of log.matchAll(/^(Item routes: .*|Items to re-read: .*)$/gm)) if (!/builder/.test(match[1])) extras.push(match[1])
  }
  const rereadText = read(path.join(home, 'reread-list.json'))
  const reread = rereadText ? (JSON.parse(rereadText).items || []).filter(item => item.firstSeen === day).map(item => item.title) : []
  const newNames = names(added, 25), missingNames = names(missing, 25), shrinkNames = names(shrunk, 25), pageNames = names(pages, 20)
  const lines = [`Record for ${day} (times are UTC)`]
  if (!newCount && !missingCount && !shrinkCount && !added.length && !missing.length && !shrunk.length && !changed && !pageAdded && !lost && !refused.length && !failures.length && !reread.length) lines.push('Nothing changed today.')
  lines.push(`New game items: ${newCount || added.length ? `${newCount} reported${newNames ? `; ${newNames}` : ''}` : 'none'}`)
  lines.push(`Missing game items and shrunken lists: ${missingCount || shrinkCount || missing.length || shrunk.length ? `${missingCount} missing, ${shrinkCount} shrunken${missingNames ? `; ${missingNames}` : ''}${shrinkNames ? `; ${shrinkNames}` : ''}` : 'none'}`)
  if (omitted) lines.push(`The game reports did not name ${Math.max(0, newCount + missingCount - new Set(added).size - new Set(missing).size)} further items.`)
  lines.push(`Wiki pages changed / added / lost: ${applied && (changed || pageAdded || lost) ? `${changed} changed, ${pageAdded} added, ${lost} lost (sum of applied updates)${pageNames ? `; ${pageNames}` : ''}` : 'none'}`)
  lines.push(`Refused wiki updates: ${[...new Set(refused)].join('; ') || 'none'}`)
  lines.push(`Failed checks: ${[...new Set(failures)].join('; ') || 'none'}`)
  lines.push(`New items on the re-read list: ${names(reread, 25) || 'none'}`)
  lines.push(...extras)
  let omittedUnsafe = false
  const safeLines = lines.filter(line => {
    try { if (!safeName(line.replace('changed / added / lost', 'changed added lost'))) throw new Error('unsafe'); assertPublicSafe(line); return true }
    catch { omittedUnsafe = true; return false }
  })
  if (omittedUnsafe) safeLines.push('A line was left out because it was not safe to show.')
  const text = safeLines.join('\n') + '\n'
  assertPublicSafe(text)
  const dir = path.join(home, 'daily')
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, `record-${day}.txt`)
  const temp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(temp, text)
  fs.renameSync(temp, target)
  return target
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  let day, root
  while (args.length) {
    const arg = args.shift()
    if (arg === '--root' && args.length) root = args.shift()
    else if (!day && /^\d{4}-\d{2}-\d{2}$/.test(arg)) day = arg
    else throw new Error('Usage: daily-record [YYYY-MM-DD] [--root FOLDER]')
  }
  buildDailyRecord({ root, day })
}

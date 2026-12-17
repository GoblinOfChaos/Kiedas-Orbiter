// Builds src-tauri/data/assets/data/captura-scenes.json (Captura photo scenes) from the saved
// XML wiki page "Captura" (wiki_xml_export/current/*.xml, SceneBox rows).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = process.env.WIKI_XML_DIR || path.resolve(root, '../../wiki_xml_export/current')
const out = path.join(root, 'src-tauri/data/assets/data/captura-scenes.json')
let text = ''
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.xml'))) {
  const t = fs.readFileSync(path.join(dir, f), 'utf8')
  const m = t.match(/<title>Captura<\/title>[\s\S]*?<text[^>]*>([\s\S]*?)<\/text>/)
  if (m) { text = m[1]; break }
}
if (!text) throw new Error('Captura page not found in ' + dir)
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
const clean = (s) => decode(String(s || ''))
  .replace(/<br\s*\/?>/gi, ' ')
  .replace(/\{\{sc\|([^|{}]+)\}\}/gi, (_, n) => n + ' Standing')
  .replace(/\{\{pc\|([^|{}]+)\}\}/gi, (_, n) => n + ' Platinum')
  .replace(/\{\{Resource\|([^|{}]+)(?:\|[^{}]*)?\}\}/g, '$1')
  .replace(/\{\{Faction\|([^|{}]+)\}\}/g, '$1')
  .replace(/\{\{[^|{}]+\|([^|{}]+)(?:\|[^{}]*)?\}\}/g, '$1')
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
  .replace(/\s+/g, ' ').trim()
// Split on | only outside {{ }} and [[ ]] (the wiki nests templates and links inside each field).
function splitTop(str) {
  const parts = []; let depth = 0; let cur = ''
  for (let i = 0; i < str.length; i++) {
    const two = str.slice(i, i + 2)
    if (two === '{{' || two === '[[') { depth++; cur += two; i++; continue }
    if (two === '}}' || two === ']]') { depth--; cur += two; i++; continue }
    if (str[i] === '|' && depth === 0) { parts.push(cur); cur = ''; continue }
    cur += str[i]
  }
  parts.push(cur)
  return parts
}
const rows = []
for (const m of decode(text).matchAll(/\{\{SceneBox\|([\s\S]*?)\}\}\n/g)) {
  const parts = splitTop(m[1])
  if (parts.length < 3) continue
  const [image, area, name, price = '', tradable = '', how = '', requirement = ''] = parts
  rows.push({ name: clean(name), area: clean(area), price: clean(price), tradable: /^yes/i.test(tradable.trim()), howToGet: clean(how), requirement: clean(requirement), image: image.trim() })
}
fs.writeFileSync(out, JSON.stringify({ _source: 'Warframe Wiki page Captura (CC BY-NC-SA 3.0)', scenes: rows }, null, 1) + '\n')
console.log('scenes written:', rows.length)

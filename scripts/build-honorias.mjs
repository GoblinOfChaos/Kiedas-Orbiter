// Builds src-tauri/data/assets/data/honorias.json (player titles) from the saved XML wiki data page
// wiki_xml_export/module-json/Module_Honorias_data.json (made by scripts/wiki-xml-modules-to-json.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = process.env.HONORIAS_SRC || path.resolve(root, '../../wiki_xml_export/module-json/Module_Honorias_data.json')
const out = path.join(root, 'src-tauri/data/assets/data/honorias.json')
const clean = (s) => String(s || '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\s+/g, ' ').trim()
const j = JSON.parse(fs.readFileSync(src, 'utf8'))
const rows = []
for (const [key, v] of Object.entries(j)) {
  if (key === '_attribution' || !v?.InternalName) continue
  rows.push({
    uniqueName: v.InternalName, name: v.Name || key, description: clean(v.Description),
    position: v.Position || '', tags: v.Tags || [], price: v.Price || null, introduced: v.Introduced || '',
  })
}
rows.sort((a, b) => a.name.localeCompare(b.name))
fs.writeFileSync(out, JSON.stringify({ _source: 'Warframe Wiki Module:Honorias/data (CC BY-NC-SA 3.0)', titles: rows }, null, 1) + '\n')
console.log('titles written:', rows.length)

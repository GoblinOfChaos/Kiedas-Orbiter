// Reads src/index.css and unwraps Tailwind 4 "@utility name { ... }" blocks into plain rules
// (".name { ... }" and "&..." children as ".name..."), so tests can check the same values as before.
import fs from 'node:fs'
import postcss from 'postcss'

export function loadCss(url = new URL('../../src/index.css', import.meta.url)) {
  const root = postcss.parse(fs.readFileSync(url, 'utf8'))
  root.walkAtRules('utility', (at) => {
    const name = '.' + at.params.trim()
    const own = at.nodes.filter((n) => n.type === 'decl' || n.type === 'comment')
    const kids = at.nodes.filter((n) => n.type === 'rule')
    const flat = []
    if (own.some((n) => n.type === 'decl')) {
      const rule = postcss.rule({ selector: name, source: at.source })
      own.forEach((n) => rule.append(n.clone()))
      flat.push(rule)
    }
    for (const kid of kids) {
      const copy = kid.clone()
      copy.selector = kid.selector.split(',').map((s) => s.trim().replace(/&/g, name)).join(', ')
      copy.source = kid.source
      flat.push(copy)
    }
    flat.forEach((r) => at.before(r))
    at.remove()
  })
  return root
}

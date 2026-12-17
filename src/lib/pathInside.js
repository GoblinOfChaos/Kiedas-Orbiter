export function isInside(child, parent) {
  const clean = (path) => {
    if (typeof path !== 'string') return null
    const value = path.replace(/\\/g, '/')
    const root = value.match(/^(?:[A-Za-z]:\/|\/)/)?.[0]
    if (!root) return null
    const parts = []
    for (const part of value.slice(root.length).split('/')) {
      if (!part || part === '.') continue
      if (part === '..') parts.pop()
      else parts.push(part)
    }
    return root + parts.join('/')
  }
  const normalizedChild = clean(child)
  const normalizedParent = clean(parent)
  if (!normalizedChild || !normalizedParent) return false
  return normalizedChild === normalizedParent || normalizedChild.startsWith(normalizedParent.endsWith('/') ? normalizedParent : normalizedParent + '/')
}

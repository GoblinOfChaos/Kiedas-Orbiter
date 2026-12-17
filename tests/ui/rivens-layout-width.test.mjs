import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../../src/components/PreviewRivensLayout.jsx', import.meta.url), 'utf8')

test('Rivens uses measured width tiers instead of a CSS container', () => {
  assert.doesNotMatch(source, /containerType|containerName|@container|\bcqi\b|\bcqw\b/)
  assert.match(source, /useSectionWidth\(/)
  assert.match(source, /data-wide=/)
  assert.match(source, /data-gap-tier=/)
  const helper = source.match(/function getRivensLayout\(width\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(helper, 'width calculation is present')
  const getLayout = vm.runInNewContext(`(${helper})`)
  for (let width = 0; width <= 2000; width += 100) {
    const layout = getLayout(width)
    assert.equal(layout.gap, Math.min(50, Math.max(20, width * 0.04)), `gap at ${width}px`)
    assert.ok(source.includes(`[data-gap-tier="${layout.gap}"] [data-preview-rivens-grid] { gap: ${layout.gap}px; }`), `CSS gap at ${width}px`)
    assert.ok(Math.abs(getLayout(width + 99).gap - Math.min(50, Math.max(20, (width + 99) * 0.04))) < 4, `gap difference at ${width + 99}px`)
  }
  assert.equal(getLayout(759).wide, false)
  assert.equal(getLayout(760).wide, true)
  assert.equal(getLayout(799).gap, getLayout(700).gap)
})

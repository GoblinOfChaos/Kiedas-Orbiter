import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../../src/components/PreviewRelicsLayout.jsx', import.meta.url), 'utf8')

test('Relics uses the measured 760px cutoff without a CSS container', () => {
  assert.doesNotMatch(source, /containerType|containerName|@container|\bcqi\b|\bcqw\b/)
  assert.match(source, /useSectionWidth\(/)
  assert.match(source, /data-wide=/)
  const helper = source.match(/function getRelicsLayout\(width\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(helper, 'width calculation is present')
  const getLayout = vm.runInNewContext(`(${helper})`)
  assert.equal(getLayout(759).wide, false)
  assert.equal(getLayout(760).wide, true)
  for (const name of ['primary-controls', 'ownership', 'squad', 'target', 'secondary-controls', 'rail', 'traces']) {
    assert.ok(source.includes(`[data-preview-relics-layout][data-wide] [data-preview-relics-${name}]`), `wide setting for ${name}`)
  }
})

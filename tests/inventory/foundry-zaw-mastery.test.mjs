import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire, registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const require = createRequire(import.meta.url)
const { transformSync } = createRequire(require.resolve('vite'))('esbuild')
const screenUrl = new URL('../../src/screens/Foundry.jsx', import.meta.url).href

// Execute the complete screen in memory, including its actual button handlers.
// Only its surroundings are replaced: no app build, browser, window or bundle.
registerHooks({
  resolve(spec, context, next) {
    if (context.parentURL === screenUrl) {
      let source
      if (spec === 'react') source = `
        export const useState = (initial) => globalThis.__task33.useState(initial);
        export const useMemo = (fn) => fn();
        export const useEffect = () => {};
        export const useLayoutEffect = () => {};
        export const useRef = (initial) => ({ current: initial ?? null });
      `
      else if (spec.endsWith('/MonitoringContext')) source = 'export const useMonitoring = () => globalThis.__task33.monitoring;'
      else if (spec.endsWith('/UiContext')) source = 'export const useUi = () => ({t: (key) => key});'
      else if (spec.endsWith('/logging/logger')) source = 'export const event = () => {};'
      else if (spec.endsWith('/warframeUtils')) source = 'export const resolveAnyImage = () => null;'
      else if (spec.endsWith('/buildProfile')) source = 'export const IS_PREVIEW = true;'
      else if (spec.endsWith('/categoryLabels')) source = 'export const categoryDisplayLabel = (value) => value;'
      else if (spec === 'lucide-react') source = 'export const Check="Check", Hammer="Hammer", Search="Search", Star="Star";'
      else if (spec.endsWith('/UI')) source = 'export const PageLayout="PageLayout", Card="Card", Input="Input", Tabs="Tabs", MonitorState="MonitorState";'
      else if (spec.endsWith('/ItemImage') || spec.endsWith('/FarmingTargetAction') || spec.endsWith('.css')) source = 'export default function Empty() { return null; }'
      if (source) return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
    }
    return next(spec, context)
  },
  load(url, context, next) {
    if (url === screenUrl) return {
      format: 'module', shortCircuit: true,
      source: transformSync(fs.readFileSync(fileURLToPath(url), 'utf8'), { loader: 'jsx', jsx: 'automatic', format: 'esm' }).code,
    }
    return next(url, context)
  },
})

function descendants(node) {
  if (Array.isArray(node)) return node.flatMap(descendants)
  if (!node || typeof node !== 'object' || !node.props) return []
  return [node, ...descendants(node.props.children), ...descendants(node.props.headerPanel)]
}

function screenHarness(Foundry, inventoryData) {
  const values = []
  let cursor = 0
  let tree
  globalThis.__task33 = {
    monitoring: { inventoryData, isInventoryLoading: false, EI: {}, nameToImage: {}, uniqueNameToName: {} },
    useState(initial) {
      const index = cursor++
      if (!(index in values)) values[index] = initial
      return [values[index], (value) => { values[index] = value }]
    },
  }
  const draw = () => { cursor = 0; tree = Foundry(); return descendants(tree) }
  return {
    draw,
    category(id) {
      const tabs = draw().find((node) => node.type === 'Tabs')
      assert.ok(tabs, 'Foundry category controls exist')
      tabs.props.onChange(id)
      draw()
    },
    mastery(value) {
      const group = draw().find((node) => node.props['aria-label'] === 'Mastery filter')
      assert.ok(group, 'Foundry mastery controls exist')
      const button = descendants(group).find((node) => node.type === 'button' && node.key === value)
      assert.ok(button, `Foundry has the ${value} mastery button`)
      button.props.onClick()
      draw()
    },
    rows: () => draw().filter((node) => node.type?.name === 'ItemCard').map((node) => node.props.item),
  }
}

const targets = [
  '/Lotus/Weapons/Ostron/Melee/ModularMelee01/Tip/TipOne',
  '/Lotus/Weapons/Ostron/Melee/ModularMeleeInfested/Tips/InfestedTipTwo',
]

test('TASK-33: real-save Zaws survive the actual Foundry mastery button changes', async (t) => {
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
  const { exportsBundle, dict } = await loadRealHarness({ dataDir, locale: 'en' })
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const { default: Foundry } = await import(screenUrl)
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
  const inventoryData = parseInventory(saved, exportsBundle, dict, 'en', null)
  const screen = screenHarness(Foundry, inventoryData)
  const evidence = []

  for (const category of ['all', 'modular']) {
    screen.category(category)
    screen.mastery('all')
    const all = screen.rows()
    for (const uniqueName of targets) {
      const row = all.find((item) => item.unique_name === uniqueName)
      assert.ok(row, `${uniqueName} appears under ${category} / All`)
      assert.equal(row.masterable, true, `${row.name} is eligible for mastery`)
      assert.equal(typeof row.mastered, 'boolean', `${row.name} has a mastery result`)
      for (const value of ['mastered', 'unmastered', 'all']) {
        screen.mastery(value)
        const present = screen.rows().some((item) => item.unique_name === uniqueName)
        const expected = value === 'all' || (value === 'mastered' ? row.mastered : !row.mastered)
        assert.equal(present, expected, `${category} / ${value}: ${row.name}`)
        const result = { category, filter: value, name: row.name, mastered: row.mastered, owned: row.owned, present }
        evidence.push(result)
        t.diagnostic(JSON.stringify(result))
      }
    }
  }
  const evidenceDir = new URL('../.cache/task-33/', import.meta.url)
  fs.mkdirSync(evidenceDir, { recursive: true })
  fs.writeFileSync(new URL('mastery-results.json', evidenceDir), `${JSON.stringify(evidence, null, 2)}\n`)
})

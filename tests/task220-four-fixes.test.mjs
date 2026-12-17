import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { buildFarmingTargetsScreenModel } from '../src/lib/farmingTargets/screenModel.js'

const viteRequire = createRequire(createRequire(import.meta.url).resolve('vite'))
const { build } = viteRequire('esbuild')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cacheDir = path.join(root, 'tests/.cache/task220')

async function loadBundledModule(name, entryPath, plugins = []) {
  const result = await build({
    plugins,
    entryPoints: [entryPath],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    packages: 'external',
  })
  fs.mkdirSync(cacheDir, { recursive: true })
  const dir = fs.mkdtempSync(path.join(cacheDir, `${name}-`))
  const file = path.join(dir, 'mod.mjs')
  fs.writeFileSync(file, result.outputFiles[0].text)
  return import(pathToFileURL(file).href)
}

test('(2) History Log sums all entries in the selected range, not only the newest 200', async () => {
  const plugin = {
    name: 'history-stubs',
    setup(b) {
      b.onLoad({ filter: /src[\\/]screens[\\/]History\.jsx$/ }, (args) => ({
        contents: fs.readFileSync(args.path, 'utf8') + '\nexport { Log as __test_Log }\n',
        loader: 'jsx',
      }))
      b.onResolve({ filter: /^\.\.\/(contexts|components|lib\/(warframeUtils|inventoryParser))|^recharts$/ }, (args) => ({
        path: args.path,
        namespace: 'stub',
      }))
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: `
          export const useUi = () => ({ t: (k) => k, locale: 'en' })
          export const useMonitoring = () => ({})
          export const PageLayout = ({ children }) => children
          export const Card = ({ children }) => children
          export const resolveItemName = (k) => k
          export const relicNameFromPath = (k) => k
          export const ResponsiveContainer = () => null
          export const AreaChart = () => null
          export const Area = () => null
          export const XAxis = () => null
          export const YAxis = () => null
          export const Tooltip = () => null
          export const CartesianGrid = () => null
        `,
        loader: 'js',
      }))
    },
  }
  const mod = await loadBundledModule('history', path.join(root, 'src/screens/History.jsx'), [plugin])
  const history = Array.from({ length: 250 }, (_, i) => ({
    timestamp: 1000 + i,
    diff: { scalars: { RegularCredits: { delta: 10 } } },
  }))
  const html = renderToString(
    React.createElement(mod.__test_Log, {
      history,
      startTime: 1000,
      endTime: 2000,
      t: (k) => k,
      locale: 'en',
      dict: {},
      uniqueNameToName: {},
      exportData: {},
    })
  )
  assert.match(html, /\+(?:<!-- -->)?2,500/, `Expected +2,500 across 250 entries, got: ${html}`)
})

test('(8) UpdateProvider obeys a saved update_on_startup=false setting after loadSettings resolves', async () => {
  const state = {
    checkCalls: 0,
    savedSettings: { update_on_startup: false },
  }
  globalThis.__task220UpdateTest = state

  const plugin = {
    name: 'update-stubs',
    setup(b) {
      b.onResolve({
        filter: /^(react|@tauri-apps\/plugin-updater|@tauri-apps\/api\/window|@tauri-apps\/api\/event)$|[\\/](logging[\\/](tauri|logger)|buildProfile)$/,
      }, (args) => ({ path: args.path, namespace: 'ustub' }))
      b.onLoad({ filter: /.*/, namespace: 'ustub' }, (args) => {
        if (args.path === 'react') {
          return {
            contents: `
              const pendingEffects = []
              export function createContext() {
                return { Provider: ({ children }) => children }
              }
              export function useContext() { return {} }
              export function useState(init) { return [typeof init === 'function' ? init() : init, () => {}] }
              export function useRef(init) { return { current: init } }
              export function useCallback(fn) { return fn }
              export function useEffect(fn) { pendingEffects.push(fn) }
              export function __flushEffects() {
                while (pendingEffects.length) pendingEffects.shift()()
              }
            `,
            loader: 'js',
          }
        }
        if (args.path === '@tauri-apps/plugin-updater') {
          return {
            contents: `
              export class Update {}
              export async function check() {
                globalThis.__task220UpdateTest.checkCalls += 1
                return null
              }
            `,
            loader: 'js',
          }
        }
        if (args.path.endsWith('logging/tauri')) {
          return {
            contents: `
              export async function invoke(cmd) {
                if (cmd === 'load_settings') {
                  await new Promise((r) => setTimeout(r, 15))
                  return globalThis.__task220UpdateTest.savedSettings
                }
                return null
              }
            `,
            loader: 'js',
          }
        }
        if (args.path.endsWith('buildProfile')) {
          return { contents: 'export const IS_PREVIEW = false', loader: 'js' }
        }
        return {
          contents: `
            export const getCurrentWindow = () => ({ close: async () => {} })
            export const listen = async () => () => {}
            export const error = () => {}
          `,
          loader: 'js',
        }
      })
      b.onLoad({ filter: /src[\\/]contexts[\\/]UpdateContext\.jsx$/ }, (args) => ({
        contents: fs.readFileSync(args.path, 'utf8') + '\nexport { __flushEffects } from "react"\n',
        loader: 'jsx',
      }))
    },
  }

  const mod = await loadBundledModule('update', path.join(root, 'src/contexts/UpdateContext.jsx'), [plugin])
  mod.UpdateProvider({ children: null })
  mod.__flushEffects()
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(state.checkCalls, 0, 'checkForUpdates must not run when saved update_on_startup is false')
})

test('(14) buildFarmingTargetsScreenModel excludes archived and complete targets from needed items', () => {
  const model = buildFarmingTargetsScreenModel({
    targets: [
      { id: 't-active', itemType: '/Lotus/Active', name: 'Active Item', quantity: 2, status: 'active' },
      { id: 't-archived', itemType: '/Lotus/Archived', name: 'Archived Item', quantity: 3, status: 'archived' },
      { id: 't-complete', itemType: '/Lotus/Complete', name: 'Complete Item', quantity: 4, status: 'complete' },
    ],
    inventoryData: {},
    exportData: {},
    dropIndex: {},
  })
  const keys = model.ledger.map((item) => item.itemType)
  assert.deepEqual(keys, ['/Lotus/Active'])
})

test('(15) Mastery counts companions by unique_name so two companions with the same name count as 2', async () => {
  const plugin = {
    name: 'mastery-stubs',
    setup(b) {
      b.onResolve({
        filter: /^(\.\.\/contexts\/|\.\.\/components\/|\.\.\/lib\/logging\/tauri|\.\.\/lib\/buildProfile|lucide-react)/,
      }, (args) => ({ path: args.path, namespace: 'mstub' }))
      b.onLoad({ filter: /.*/, namespace: 'mstub' }, (args) => {
        if (args.path === '../contexts/MonitoringContext') {
          return {
            contents: `
              export const useMonitoring = () => ({
                isInventoryLoading: false,
                masteryProgress: 0,
                inventoryData: {
                  account: { mastery_rank: 1, mastery_xp: 6000 },
                  beasts: [
                    { unique_name: '/Lotus/Types/Game/KubrowPet/BeastOne', name: 'Helminth Charger', mastered: true, mastery_xp: 6000 },
                    { unique_name: '/Lotus/Types/Game/KubrowPet/BeastTwo', name: 'Helminth Charger', mastered: false, mastery_xp: 0 },
                  ],
                },
              })
            `,
            loader: 'js',
          }
        }
        if (args.path === '../contexts/UiContext') {
          return { contents: `export const useUi = () => ({ t: (k) => k, locale: 'en' })`, loader: 'js' }
        }
        if (args.path === '../components/UI') {
          return {
            contents: `
              export const PageLayout = ({ children }) => children
              export const Card = ({ children }) => children
              export const MonitorState = () => null
            `,
            loader: 'js',
          }
        }
        if (args.path === '../lib/buildProfile') {
          return { contents: 'export const IS_PREVIEW = false', loader: 'js' }
        }
        if (args.path === '../lib/logging/tauri') {
          return { contents: 'export const convertFileSrc = (x) => x; export const invoke = async () => null', loader: 'js' }
        }
        if (args.path === '../components/PreviewMasteryLayout') {
          return { contents: 'export default ({ children }) => children', loader: 'js' }
        }
        return {
          contents: `
            export const Trophy = () => null
            export const X = () => null
            export const Check = () => null
            export const Circle = () => null
          `,
          loader: 'js',
        }
      })
    },
  }

  const mod = await loadBundledModule('mastery', path.join(root, 'src/screens/Mastery.jsx'), [plugin])
  const html = renderToString(React.createElement(mod.default))
  const match = html.match(/mastery\.cat_companions[\s\S]{0,400}/)
  assert.ok(match, 'Companions category row must render')
  assert.match(match[0], /1\s*(?:<!-- -->)?\s*\/\s*(?:<!-- -->)?\s*2/, `Expected 1/2 for 2 distinct companions with the same name, got: ${match[0]}`)
})

import fs from 'node:fs'
import { createRequire } from 'node:module'
import React from 'react'

// Translate JSX for a plain Node test; do not bundle or start the app.
const require = createRequire(createRequire(import.meta.url).resolve('tailwindcss'))
const { transform } = require('sucrase')

export function readComponent(relative, name, dependencies) {
  const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8')
    .replace(/^import .* from ['"].*['"];?\s*$/gm, '')
    .replace('export default function ', 'function ')
  const { code } = transform(source, { transforms: ['jsx'], production: true, jsxRuntime: 'classic' })
  return new Function('React', ...Object.keys(dependencies), `${code}\nreturn ${name}`)(React, ...Object.values(dependencies))
}

export function loadRelics(context, extra = {}) {
  const element = (type) => ({ children, ...props }) => React.createElement(type, props, children)
  const icon = () => null
  const t = (key, values) => values ? `${key} ${JSON.stringify(values)}` : key
  return readComponent('../../src/screens/Relics.jsx', 'Relics', {
    ...React,
    useUi: () => ({ t }),
    useSidePanelRoom: () => ({ reserve: 0, sideBySide: false }),
    useMonitoring: () => context,
    usePanelClosingRule: () => {},
    useSidePanelRoom: () => ({ reserve: 0, sideBySide: false }),
    useAcquisitionDrawer: () => ({ openKey: null, toggle() {}, close() {} }),
    invoke: async () => null,
    convertFileSrc: (value) => value,
    IS_PREVIEW: true,
    PreviewRelicsLayout: ({ children }) => React.createElement('section', null, children),
    RelicCardGrid: readComponent('../../src/components/RelicCardGrid.jsx', 'RelicCardGrid', { ...React }),
    PageLayout: ({ children, headerPanel, subtitle }) => React.createElement('main', null, subtitle, headerPanel, children),
    Card: ({ children, glow, ...props }) => React.createElement('div', props, children),
    Input: element('input'), Tabs: () => null, MonitorState: () => null,
    Search: icon, AlertCircle: icon, Zap: icon, TrendingUp: icon, Coins: icon, ArrowUpDown: icon,
    ItemImage: ({ placeholderClassName, ...props }) => React.createElement('img', props),
    ...extra,
  })
}

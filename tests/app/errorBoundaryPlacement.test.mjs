import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// TASK-32: a page crash must not shut down MonitoringProvider (it feeds the
// relic overlay). The inner ErrorBoundary must therefore sit inside it.
const src = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8')
const root = src.slice(src.indexOf('export default function App'))
const pos = (tag) => root.lastIndexOf(tag)

test('main-window crash screen wraps the pages, not the monitoring provider', () => {
  const monitoringOpen = pos('<MonitoringProvider>')
  const monitoringClose = pos('</MonitoringProvider>')
  const innerBoundaryOpen = root.lastIndexOf('<ErrorBoundary>')
  const innerBoundaryClose = root.lastIndexOf('</ErrorBoundary>', monitoringClose)
  assert.ok(monitoringOpen > 0 && monitoringClose > monitoringOpen)
  assert.ok(innerBoundaryOpen > monitoringOpen, 'boundary opens inside MonitoringProvider')
  assert.ok(innerBoundaryClose < monitoringClose, 'boundary closes inside MonitoringProvider')
})

test('the boundary still wraps SetupScreen and AppContent', () => {
  const open = root.lastIndexOf('<ErrorBoundary>')
  const close = root.lastIndexOf('</ErrorBoundary>', root.lastIndexOf('</MonitoringProvider>'))
  const inner = root.slice(open, close)
  assert.ok(inner.includes('<SetupScreen />') && inner.includes('<AppContent />'))
})

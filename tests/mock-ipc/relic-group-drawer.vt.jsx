// Run from the repository root with the existing mock-ipc config and --mode preview.
import { test, expect, afterEach } from 'vitest'
import React, { useState } from 'react'
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks'

const names = ['AklexPrimeLink', 'LexPrimeBlueprint', 'LexPrimeBarrel', 'LexPrimeReceiver']
const tiers = ['Rare', 'Uncommon', 'Common', 'Common']
const indexKeys = ['recipeResultIndex', 'marketIndex', 'bundleIndex', 'syndicateIndex', 'wikiSigilIndex', 'wikiVendorIndex', 'wikiTennoGenIndex', 'wikiBaroIndex', 'exportVendorIndex', 'alwaysAvailableIndex', 'glyphSupplementIndex', 'wikiBlueprintIndex', 'wikiResearchIndex', 'relicStateIndex', 'wikiResourceIndex', 'wikiPageAcquisitionIndex', 'wikiAcquisitionStatusIndex', 'exaltedWeaponIndex', 'exportComponentIndex']

afterEach(() => clearMocks())

async function openDrawers({ alternativeGroup = false } = {}) {
  // Initialize the fake desktop before importing app code that uses it on load.
  mockWindows('main')
  mockIPC(async () => null, { shouldMockEvents: true })
  window.AudioContext ??= class { async suspend() {} }
  const { installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx')
  const rust = installFakeRust({ answers: realAnswers({ load_settings: () => ({ gameLocale: 'en' }) }) })
  const { useMonitoring } = await import('../../src/contexts/MonitoringContext')
  const { default: PreviewAcquisitionDrawer } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer')
  const { getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo')
  const { getRelicCatalog } = await import('../../src/lib/relicParser')
  const { deRelicTruth } = await import('../../src/lib/acquisitionModel/deRelicTruth')
  let expectedRelics = []

  function Drawers() {
    const ctx = useMonitoring()
    const [selected, select] = useState(null)
    if (!ctx.exportData || !ctx.dropIndex) return <p>Waiting for saved data</p>
    const pool = getRelicCatalog(ctx.exportData, 'en').find((row) => row.key === 'Axi A2')?.rewards || []
    const rewards = names.map((name) => pool.find((reward) => reward.uniqueName?.endsWith('/' + name))).filter(Boolean)
    const info = selected ? getAcquisitionInfo(selected.uniqueName, selected.name, ctx.dropIndex, {}, ...indexKeys.map((key) => ctx[key])) : null
    expectedRelics = selected ? deRelicTruth(selected.uniqueName, ctx.exportData) : []
    // This clearly marked fixture checks the existing alternatives section.
    // All relic rows and tiers still come from the saved DE export.
    if (info && alternativeGroup) info.sources = [{ type: 'wiki', text: 'Test-only route' }, ...info.sources]
    const item = selected ? { uniqueName: selected.uniqueName, displayName: selected.name, info } : null
    return <>
      {rewards.map((reward) => <button key={reward.uniqueName} data-test-part={reward.uniqueName.split('/').at(-1)} onClick={() => select(reward)}>{reward.name}</button>)}
      <PreviewAcquisitionDrawer item={item} onClose={() => select(null)} />
    </>
  }

  const screen = await drawScreen(async () => ({ default: Drawers }), { settleMs: 800 })
  try {
    for (let attempt = 0; attempt < 60 && screen.el.querySelectorAll('[data-test-part]').length !== 4; attempt++) await wait(500)
    expect(screen.el.querySelectorAll('[data-test-part]')).toHaveLength(4)
  } catch (error) {
    await screen.close()
    throw error
  }
  return {
    ...screen, rust,
    expectedRelics: () => expectedRelics,
    async select(name) {
      await React.act(async () => screen.el.querySelector(`[data-test-part="${name}"]`).click())
      await wait(100)
      return screen.el.querySelector('[role="dialog"]')
    },
  }
}

const click = async (button) => React.act(async () => button.click())
const rowLabels = (root) => [...root.querySelectorAll('.preview-acq-featured-text, .preview-acq-alt-row-text')].map((row) => row.textContent)

test('all four real Axi A2 reward drawers show exact tiers; large groups toggle and reset; small lists stay individual', async () => {
  const screen = await openDrawers()
  try {
    for (const [index, name] of names.entries()) {
      const drawer = await screen.select(name)
      const expectedLabel = `Axi A2 (${tiers[index]})`
      const group = drawer.querySelector('.preview-acq-featured .preview-acq-source-group')
      if (name === 'AklexPrimeLink') {
        expect(screen.expectedRelics().length).toBeLessThan(30)
        expect(group).toBeNull()
        expect(drawer.querySelector('.preview-acq-featured-text')).toBeTruthy()
        expect(drawer.querySelector('.preview-acq-source-group')).toBeNull()
        const alternatives = drawer.querySelector('.preview-acq-alternatives > button')
        const before = rowLabels(drawer)
        expect(before).toHaveLength(1)
        if (screen.expectedRelics().length > 1) {
          expect(alternatives.getAttribute('aria-expanded')).toBe('false')
          await click(alternatives)
          expect(rowLabels(drawer)).toHaveLength(screen.expectedRelics().length)
          expect(rowLabels(drawer)).toContain(expectedLabel)
          await click(alternatives)
          expect(rowLabels(drawer)).toEqual(before)
          await click(alternatives)
        } else {
          expect(alternatives).toBeNull()
          expect(before).toEqual([expectedLabel])
        }
      } else {
        expect(screen.expectedRelics().length).toBeGreaterThan(30)
        expect(group).toBeTruthy()
        const toggle = group.querySelector('button[aria-expanded]')
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
        expect(rowLabels(group)).toEqual([])
        await click(toggle)
        expect(toggle.getAttribute('aria-expanded')).toBe('true')
        expect(rowLabels(group)).toHaveLength(screen.expectedRelics().length)
        expect(rowLabels(group)).toContain(expectedLabel)
        await click(toggle)
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
        expect(rowLabels(group)).toEqual([])
        await click(toggle)
      }
      expect(rowLabels(drawer)).toContain(expectedLabel)
      expect(rowLabels(drawer).join(' ')).not.toMatch(/Intact|Exceptional|Flawless|Radiant/)
    }
    // Revisit an opened item while keeping the drawer mounted.
    const revisited = await screen.select('LexPrimeBlueprint')
    expect(revisited.querySelector('.preview-acq-source-group button').getAttribute('aria-expanded')).toBe('false')
    expect(rowLabels(revisited)).toEqual([])
    expect(screen.errors).toEqual([])
  } finally { await screen.close() }
})

test('an alternative relic group remains closed initially and uses the same open and close behavior', async () => {
  const screen = await openDrawers({ alternativeGroup: true })
  try {
    const drawer = await screen.select('LexPrimeBlueprint')
    expect(drawer.querySelector('.preview-acq-featured-text').textContent).toBe('Test-only route')
    const alternatives = drawer.querySelector('.preview-acq-alternatives > button')
    expect(alternatives.getAttribute('aria-expanded')).toBe('false')
    expect(drawer.querySelector('.preview-acq-source-group')).toBeNull()
    await click(alternatives)
    const group = drawer.querySelector('.preview-acq-source-group')
    const toggle = group.querySelector('button')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(rowLabels(group)).toEqual([])
    await click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(rowLabels(group)).toContain('Axi A2 (Uncommon)')
    expect(rowLabels(group)).toHaveLength(screen.expectedRelics().length)
    await click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(rowLabels(group)).toEqual([])
    expect(screen.errors).toEqual([])
  } finally { await screen.close() }
})

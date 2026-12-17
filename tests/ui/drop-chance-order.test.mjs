import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sortByChanceDesc, sortSourcesByChanceInRotations } from '../../src/lib/chanceSort.js'
import { getRelicCatalog, getRelicEV, getRelicRewardChance } from '../../src/lib/relicParser.js'
import { prepareAcquisitionSources, buildIngredientSourceRows } from '../../src/lib/relicSources.js'
import { compareTextNumeric } from '../../src/lib/textCompare.js'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { loadRelics, readComponent } from '../helpers/relic-screen-harness.mjs'

const evidence = { checks: [], catalogueRelics: 0, rewardLists: 0, squadSizes: [] }
after(() => {
  assert.equal(evidence.checks.length, 5, 'every ordering check must finish')
  fs.writeFileSync(new URL('./drop-chance-order.results.json', import.meta.url), `${JSON.stringify(evidence, null, 2)}\n`)
})

test('chance lists put higher values first, keep ties stable, and retain unknown chances', () => {
  const rows = [
    { id: 'unknown' }, { id: 'low', chance: 0.01 },
    { id: 'equal-first', chance: '25%' }, { id: 'high', chance: 0.5 },
    { id: 'equal-second', chance: 0.25 }, { id: 'zero', chance: 0 },
    { id: 'invalid', chance: NaN },
  ]
  const original = structuredClone(rows)
  assert.deepEqual(sortByChanceDesc(rows).map((row) => row.id),
    ['high', 'equal-first', 'equal-second', 'low', 'zero', 'unknown', 'invalid'])
  assert.deepEqual(rows, original, 'sorting must not change shared input')
  evidence.checks.push('mixed chance formats, stable ties, unknown values, unchanged input')
})

test('mission rotation groups remain in A/B/C/D order, with the best chance first inside each', () => {
  const rows = ['D', 'C', 'B', 'A'].flatMap((rotation) => [
    { rotation, chance: 0.1 }, { rotation, chance: 0.4 },
  ])
  const expected = ['A', 'B', 'C', 'D'].flatMap((rotation) => [[rotation, 0.4], [rotation, 0.1]])
  const pairs = (sources) => sources.map(({ rotation, chance }) => [rotation, chance])
  assert.deepEqual(pairs(sortSourcesByChanceInRotations(rows)), expected)
  assert.deepEqual(pairs(buildIngredientSourceRows({ itemType: '/Test/Ingredient', name: 'Test ingredient' }, {}, rows)), expected)
  evidence.checks.push('rotation groups and ingredient rows')
})

test('expanded acquisition lists keep the highest chances first across different source types', () => {
  const rows = [
    { type: 'mission', nodeName: 'Test low', chance: 0.01 },
    { type: 'enemy', enemyName: 'Test enemy', chance: 0.3 },
    { type: 'mission', nodeName: 'Test high', chance: 0.5 },
    { type: 'bounty', bountyName: 'Test bounty', chance: 0.2 },
    { type: 'mission', nodeName: 'Test middle', chance: 0.1 },
  ]
  const result = prepareAcquisitionSources(rows, { maxMissionRows: 1 })
  const leaves = result.flatMap((row) => row.sources || [row])
  assert.deepEqual(leaves.map((row) => row.chance), [0.5, 0.3, 0.2, 0.1, 0.01])
  assert.equal(leaves.length, rows.length)
  evidence.checks.push('mixed acquisition sources and expanded groups')
})

test('the actual Relics screen orders every saved catalogue reward list for all four refinements', async () => {
  const { exportsBundle } = await loadRealHarness({
    dataDir: process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR, locale: 'en',
  })
  const catalog = getRelicCatalog(exportsBundle)
  assert.ok(catalog.length > 0, 'saved official exports must contain relics')
  let checked = 0
  for (const refinement of ['Intact', 'Exceptional', 'Flawless', 'Radiant']) {
    const displayed = []
    const Relics = loadRelics({ inventoryData: { relics: [] }, exportData: exportsBundle, allPrices: {}, ExportImages: {} }, {
      getRelicCatalog, getRelicEV, getRelicRewardChance, sortByChanceDesc, compareTextNumeric,
      useState: (initial) => React.useState(initial === 'Intact' ? refinement : initial),
      RelicCardGrid: ({ items }) => { displayed.push(...items); return null },
    })
    renderToStaticMarkup(React.createElement(Relics))
    assert.equal(displayed.length, catalog.length)
    for (const relic of displayed) {
      const chances = relic.sortedRewards.map((reward) => getRelicRewardChance(reward, refinement, relic.rewards))
      assert.equal(chances.length, relic.rewards.length, `${relic.name}: no lost rewards`)
      assert.ok(chances.every(Number.isFinite), `${relic.name}: all chances are known`)
      for (let index = 1; index < chances.length; index += 1) {
        assert.ok(chances[index - 1] >= chances[index], `${refinement} ${relic.name}: reward ${index} is out of order`)
      }
      checked += 1
    }
  }
  console.log(`Checked ${checked} displayed reward lists from ${catalog.length} saved catalogue relics across four refinements.`)
  evidence.catalogueRelics = catalog.length
  evidence.rewardLists = checked
  evidence.checks.push('actual Relics screen, all catalogue rewards, all four refinements')
})

test('the reward overlay keeps confirmed rewards in their player positions for squads of one to four', () => {
  for (let squadSize = 1; squadSize <= 4; squadSize += 1) {
    // Test labels describe positions, not real game items or probabilities.
    const localReward = { name: 'Local position', uniqueName: '/Test/Local' }
    const ocrResults = Object.fromEntries([1, 2, 3, 4].map((slot) => [slot, {
      confirmed_reward: `Scanned position ${slot}`, item: { uniqueName: `/Test/${slot}` },
    }]))
    const values = [[], localReward, ocrResults, squadSize, {}, 14500, 100, 0]
    let index = 0
    const Overlay = readComponent('../../src/components/overlays/RelicRewardOverlay.jsx', 'RelicRewardOverlay', {
      useUi: () => ({ t: (key) => key }),
      useState: () => [values[index++], () => {}],
      useEffect() {}, useRef: (current) => ({ current }), useCallback: (fn) => fn,
      Card: () => null,
    })
    const slots = []
    function visit(element) {
      if (!React.isValidElement(element)) return
      if (element.type?.name === 'RewardSlot') slots.push(element.props)
      React.Children.forEach(element.props.children, visit)
    }
    visit(Overlay())
    assert.equal(slots.length, squadSize)
    assert.deepEqual(slots.map((slot) => slot.confirmed.confirmed_reward),
      ['Local position', ...Array.from({ length: squadSize - 1 }, (_, i) => `Scanned position ${i + 2}`)])
    assert.deepEqual(slots.map((slot) => slot.isLocal), [true, ...Array(squadSize - 1).fill(false)])
    evidence.squadSizes.push(squadSize)
  }
  evidence.checks.push('reward overlay preserves player positions')
})

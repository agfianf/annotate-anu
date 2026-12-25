import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OpenSuggestions } from './data-management-client.ts'
import { contractToExploreFiltersState, filterContractToSearchParams, hasAnyFilter, buildImageFilterContract } from './explore-filter-contract.ts'
import { drawnSuggestions } from './explore-suggestions.ts'

const label = (name: string, color: string, confidence?: number) => ({ label_id: name, label_name: name, label_color: color, confidence })
const suggestions: OpenSuggestions = {
  count: 3,
  truncated: false,
  bboxes: [
    { ...label('car', '#f00', 0.9), x_min: 0.1, y_min: 0.2, x_max: 0.3, y_max: 0.4 },
    { ...label('bus', '#00f', 0.4), x_min: 0.5, y_min: 0.5, x_max: 0.6, y_max: 0.6 },
  ],
  polygons: [{ ...label('car', '#f00'), points: [[0.8, 0.1], [0.9, 0.3], [0.7, 0.2]] }],
}
const all = { boxes: true, outlines: true }
const BOX = 'M0.1 0.2H0.3V0.4H0.1Z'
const OUTLINE = 'M0.8 0.1L0.9 0.3L0.7 0.2Z'

test('the shapes of one colour are one path, and the line below them has all', () => {
  const drawn = drawnSuggestions(suggestions, all)!
  assert.deepEqual(drawn.byColor.map(([color]) => color), ['#f00', '#00f'])
  assert.equal(drawn.byColor[0][1], BOX + OUTLINE)
  assert.equal(drawn.outline.match(/M/g)!.length, 3)
  assert.deepEqual(drawn.tags[2], { x: 0.7, y: 0.1, name: 'car', confidence: undefined, color: '#f00' })
})

test('what the display settings hide is not drawn', () => {
  assert.equal(drawnSuggestions(suggestions, { boxes: false, outlines: true })!.outline, OUTLINE)
  const confident = drawnSuggestions(suggestions, { ...all, isShown: (_id, confidence) => (confidence ?? 1) >= 0.5 })!
  assert.equal(confident.outline, BOX + OUTLINE)
  assert.equal(drawnSuggestions(suggestions, { ...all, isShown: () => false }), null)
  assert.equal(drawnSuggestions(null, all), null)
})

test('the filter is part of the contract and survives a saved view', () => {
  const none = buildImageFilterContract({ tagFilters: {}, labelRanges: {}, includeMatchMode: 'OR', excludeMatchMode: 'OR' } as never)
  assert.equal(hasAnyFilter(none), false)
  for (const wanted of [true, false]) {
    const contract = buildImageFilterContract({ ...contractToExploreFiltersState(none), hasSuggestions: wanted } as never)
    assert.equal(filterContractToSearchParams(contract).get('has_suggestions'), String(wanted))
    assert.equal(hasAnyFilter(contract), true)
    assert.equal(contractToExploreFiltersState(contract).hasSuggestions, wanted)
  }
  // A view without it switches it off again
  assert.ok('hasSuggestions' in contractToExploreFiltersState(none))
})

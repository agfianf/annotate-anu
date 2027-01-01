import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildImageFilterContract, contractToExploreFiltersState, DEFAULT_FILTERS, filterContractToSearchParams, filterContractToSnapshot, hasAnyFilter } from './explore-filter-contract.ts'

test('a bar of the size chart reaches the gallery and the export, and comes back from a saved view', () => {
  const contract = buildImageFilterContract({ ...DEFAULT_FILTERS, longer_side_min: 640, longer_side_max: 1023 })
  assert.equal(hasAnyFilter(contract), true)
  assert.equal(filterContractToSearchParams(contract).toString(), 'exclude_match_mode=OR&include_match_mode=OR&longer_side_max=1023&longer_side_min=640')
  assert.deepEqual(filterContractToSnapshot(contract), contract)

  const restored = contractToExploreFiltersState(contract)
  assert.deepEqual([restored.longer_side_min, restored.longer_side_max], [640, 1023])
  assert.deepEqual([restored.widthRange, restored.heightRange], [undefined, undefined])
  // A view without it switches it off again
  assert.ok('longer_side_min' in contractToExploreFiltersState({}))
})

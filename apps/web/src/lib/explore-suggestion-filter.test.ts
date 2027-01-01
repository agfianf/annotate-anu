import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contractToExploreFiltersState, filterContractToSearchParams, hasAnyFilter, buildImageFilterContract } from './explore-filter-contract.ts'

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

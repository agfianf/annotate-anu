import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportScopes } from '@/components/explore/gallery/exportScopes'
import { filterChips } from '@/components/explore/toolbar/filterChips'
import { decodeExploreView, encodeExploreView, exploreViewToFilterState } from '@/hooks/useExploreUrlSync'
import { buildImageFilterContract, DEFAULT_FILTERS, filterContractToSearchParams, filterContractToSnapshot, filterSnapshotToContract, RANGE_NAMES } from './explore-filter-contract'

/** These three are kept as a pair in the sidebar, so the other end is filled in. */
const PAIRS = { width: 'width', height: 'height', file_size: 'fileSize' }
const NOTHING = { search: '', selectedTaskIds: [] }
const OTHERS = { labels_together: ['a', 'b'], box_region: '0,0,3,5', polygon_region: '4,1,9,9' }

test('a choice in any chart reaches the gallery, a link and an export, and can be seen and taken off', () => {
  const choices = [
    ...RANGE_NAMES.map((name) => [name, { [`${name}_min`]: 1, [`${name}_max`]: 2 }] as const),
    // Open on one side, as the first and the last bar of a chart are
    ...RANGE_NAMES.map((name) => [name, { [`${name}_max`]: 0 }] as const),
    ...Object.entries(OTHERS).map(([name, value]) => [name, { [name]: value }] as const),
  ]
  for (const [name, choice] of choices) {
    const state = { ...DEFAULT_FILTERS, ...choice }
    const contract = buildImageFilterContract(state)
    const query = filterContractToSearchParams(contract)
    for (const [field, value] of Object.entries(choice)) assert.deepEqual(query.getAll(field), [value].flat().map(String), field)
    assert.deepEqual(filterSnapshotToContract(filterContractToSnapshot(contract)), contract, name)

    const link = decodeExploreView(encodeExploreView({ filters: contract }))
    assert.ok(link.status === 'ok', `${name} does not survive a link`)
    const { sidebar, toolbar } = exploreViewToFilterState(link.view)
    assert.deepEqual(buildImageFilterContract({ ...DEFAULT_FILTERS, ...sidebar }, toolbar), contract, name)

    const chips = filterChips(state, NOTHING, [{ id: 'a', name: 'car' }])
    assert.deepEqual(chips.map((chip) => chip.key), [name])
    assert.ok(exportScopes(contract, new Set()).some((scope) => /\(.+\)/.test(JSON.stringify(scope))), `The export does not name ${name}`)
  }
})

test('width, height and file size survive a link, with an open end too', () => {
  for (const [name, key] of Object.entries(PAIRS)) {
    for (const choice of [{ [`${name}_min`]: 100, [`${name}_max`]: 200 }, { [`${name}_min`]: 100 }, { [`${name}_max`]: 200 }]) {
      const link = decodeExploreView(encodeExploreView({ filters: choice }))
      assert.ok(link.status === 'ok')
      const state = { ...DEFAULT_FILTERS, ...exploreViewToFilterState(link.view).sidebar }
      const contract = buildImageFilterContract(state) as Record<string, number>
      for (const [field, value] of Object.entries(choice)) assert.equal(contract[field], value, field)
      // The database keeps a width in 4 bytes
      if (name !== 'file_size') assert.ok(contract[`${name}_max`] < 2 ** 31)
      assert.deepEqual(filterChips(state, NOTHING).map((chip) => chip.key), [key])
    }
  }
})

import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { decodeExploreView, encodeExploreView, exploreViewToFilterState } from '@/hooks/useExploreUrlSync'
import apiClient from './api-client'
import { buildImageFilterContract, DEFAULT_FILTERS, filterSnapshotToContract, IMAGE_FILTER_FIELDS, RANGE_FIELDS, type ImageFilterContract } from './explore-filter-contract'
import { saveFilter } from './saved-filters'

const { post } = apiClient
afterEach(() => { apiClient.post = post })

/** Every filter that Explore has, all at once. A new one fails the first assertion below until it is here. */
const EVERYTHING: ImageFilterContract = {
  ...Object.fromEntries(RANGE_FIELDS.map((field, index) => [field, field.endsWith('_min') ? 0.125 : index + 1])),
  search: 'frame_00', tag_ids: ['t1', 't2'], excluded_tag_ids: ['t3'], include_match_mode: 'AND', exclude_match_mode: 'AND',
  task_ids: [1, 2], job_id: 18, is_annotated: false, has_suggestions: false, review: ['needs_fix', 'unreviewed'],
  labels: ['l1', 'l2:0.25:0.8'], labels_together: ['l1', 'l2'], box_region: '4,4,20,15', polygon_region: '0,0,3,5',
  width_min: 640, width_max: 1920, height_min: 480, height_max: 1080, file_size_min: 1024, file_size_max: 2_000_000,
  filepath_pattern: 'night', filepath_paths: ['street/batch_07'], image_uids: ['i1', 'i2'], issues: ['blur', 'duplicate'], formats: ['JPEG', 'unknown'], channels: ['1', '3'],
}

/** What Explore always sends along, also with a single filter. */
const DEFAULTS = buildImageFilterContract(DEFAULT_FILTERS)

test('every filter of Explore comes back from the server as it was saved, and can be opened there', async () => {
  assert.deepEqual(Object.keys(EVERYTHING).sort(), IMAGE_FILTER_FIELDS)
  let sent: { name: string; filter_config: Record<string, unknown> } | undefined
  apiClient.post = (async (_url: string, body: unknown) => {
    sent = JSON.parse(JSON.stringify(body))
    // The server fills in what was not given
    const filter_config = { ...Object.fromEntries(IMAGE_FILTER_FIELDS.map((field) => [field, null])), include_match_mode: 'OR', exclude_match_mode: 'OR', ...sent!.filter_config }
    return { data: { data: { id: 'f', name: sent!.name, description: null, filter_config } } }
  }) as never
  for (const contract of [EVERYTHING, { ...DEFAULTS, search: 'night' }]) {
    const saved = await saveFilter(1, 'All of it', contract)
    assert.equal(sent!.name, 'All of it')
    assert.deepEqual(filterSnapshotToContract(saved.filter_config), contract)

    const link = decodeExploreView(encodeExploreView({ filters: filterSnapshotToContract(saved.filter_config) }))
    assert.ok(link.status === 'ok')
    const { sidebar, toolbar } = exploreViewToFilterState(link.view)
    assert.deepEqual(buildImageFilterContract({ ...DEFAULT_FILTERS, ...sidebar }, toolbar), contract)
  }
})

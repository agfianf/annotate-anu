import assert from 'node:assert/strict'
import { test } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { canBeOutdated, OBJECTS_QUERY_KEY, outdateObjects } from './explore-cache.ts'
import { filterContractKey } from './explore-filter-contract.ts'

test('only the lists of objects that a verdict or a tag can change are outdated by it', async () => {
  const client = new QueryClient()
  const key = (filters: Parameters<typeof filterContractKey>[0], project = '1') => [OBJECTS_QUERY_KEY, project, filterContractKey(filters)]
  const [all, unseen, tagged, elsewhere] = [key({}), key({ review: ['unreviewed'] }), key({ excluded_tag_ids: ['t'] }), key({ review: ['good'] }, '2')]
  for (const queryKey of [all, unseen, tagged, elsewhere]) client.setQueryData(queryKey, { pages: [], pageParams: [] })
  const outdated = () => [all, unseen, tagged, elsewhere].map((queryKey) => client.getQueryState(queryKey)!.isInvalidated)

  outdateObjects(client, '1', 'review')
  assert.deepEqual(outdated(), [false, true, false, false])
  outdateObjects(client, '1', 'tag_ids')
  assert.deepEqual(outdated(), [false, true, true, false])
  assert.deepEqual([all, unseen, tagged].map(canBeOutdated), [false, true, true])
})

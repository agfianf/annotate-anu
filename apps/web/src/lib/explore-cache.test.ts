import assert from 'node:assert/strict'
import { test } from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { canBeOutdated, EXPLORE_QUERY_KEY, OBJECTS_QUERY_KEY, outdateImages, outdateObjects, shownLists } from './explore-cache.ts'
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

test('a list that came to the screen after a change is read again, and the one that has the change is not', async () => {
  const client = new QueryClient()
  const key = (review: 'unreviewed' | 'good' | 'needs_fix') => [EXPLORE_QUERY_KEY, '1', filterContractKey({ review: [review] })]
  let reads: string[] = []
  const show = (review: 'unreviewed' | 'good' | 'needs_fix') =>
    new QueryObserver(client, { queryKey: key(review), staleTime: Infinity, queryFn: () => { reads.push(review); return reads.length === 1 && review === 'needs_fix' ? new Promise<string>(() => {}) : 'new' } }).subscribe(() => {})
  client.setQueryData(key('unreviewed'), 'old')
  client.setQueryData(key('good'), 'old')

  let stop = show('unreviewed')
  const kept = shownLists(client, '1')
  await outdateImages(client, '1', 'review', kept)
  assert.deepEqual([reads, client.getQueryState(key('good'))!.isInvalidated], [[], true])

  client.setQueryData(key('good'), 'old')
  stop()
  stop = show('good')
  await outdateImages(client, '1', 'review', kept)
  assert.deepEqual([reads, client.getQueryData(key('good'))], [['good'], 'new'])
  stop()

  // Its first answer was asked for before the change, and never counts
  reads = []
  stop = show('needs_fix')
  await outdateImages(client, '1', 'review', kept)
  assert.deepEqual([reads, client.getQueryData(key('needs_fix'))], [['needs_fix', 'needs_fix'], 'new'])
  stop()
  client.clear()
})

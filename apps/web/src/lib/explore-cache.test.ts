import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InfiniteQueryObserver, QueryClient, type InfiniteData } from '@tanstack/react-query'
import type { ExploreResponse, SharedImage } from './data-management-client.ts'
import { canBeOutdated, canTakeTags, isLoadingMore, needsPagesAgain, OBJECTS_QUERY_KEY, outdateObjects, withTags } from './explore-cache.ts'
import { filterContractKey } from './explore-filter-contract.ts'

const tag = (name: string) => ({ id: name, name }) as unknown as SharedImage['tags'][number]
const page = (...ids: string[]) => ({ images: ids.map((id) => ({ id, tags: [tag('old')] })) }) as unknown as ExploreResponse
const loaded = (...pages: ExploreResponse[]): InfiniteData<ExploreResponse> => ({ pages, pageParams: pages.map((_, index) => index + 1) })

test('only the changed image and its page are new', () => {
  const data = loaded(page('a', 'b'), page('c'))
  const after = withTags(data, new Map([['b', [tag('new')]]]))!
  assert.deepEqual(after.pages[0].images[1].tags.map(({ name }) => name), ['new'])
  assert.equal(after.pages[0].images[0], data.pages[0].images[0])
  assert.equal(after.pages[1], data.pages[1])
  assert.equal(data.pages[0].images[1].tags[0].name, 'old')
})

test('the last tag can go, and pages without the image stay the same', () => {
  const data = loaded(page('a'))
  assert.deepEqual(withTags(data, new Map([['a', []]]))!.pages[0].images[0].tags, [])
  assert.equal(withTags(data, new Map([['x', []]])), data)
  assert.equal(withTags(undefined, new Map([['x', []]])), undefined)
})

test('pages are read again for a filter on tags and while a page is loading', () => {
  const query = (filters: Parameters<typeof filterContractKey>[0], fetchStatus = 'idle') => ({
    queryKey: ['project-explore-infinite', '1', filterContractKey(filters), 100],
    state: { fetchStatus },
  })
  assert.equal(needsPagesAgain(query({})), false)
  assert.equal(needsPagesAgain(query({ search: 'car' })), false)
  assert.equal(needsPagesAgain(query({ tag_ids: ['t'] })), true)
  assert.equal(needsPagesAgain(query({ excluded_tag_ids: ['t'] })), true)
  assert.equal(needsPagesAgain(query({}, 'fetching')), true)
})

test('a page that is being added is told apart from all pages being read again', () => {
  assert.equal(isLoadingMore({ state: { fetchStatus: 'fetching', fetchMeta: { fetchMore: { direction: 'forward' } } } }), true)
  assert.equal(isLoadingMore({ state: { fetchStatus: 'fetching', fetchMeta: null } }), false)
  assert.equal(isLoadingMore({ state: { fetchStatus: 'idle', fetchMeta: { fetchMore: { direction: 'forward' } } } }), false)
})

test('a filter that was left and waits to be read again keeps waiting', async () => {
  const client = new QueryClient()
  const key = (filter: string) => ['project-explore-infinite', '1', filter, 100]
  const write = () =>
    client.setQueriesData<InfiniteData<ExploreResponse>>({ queryKey: ['project-explore-infinite'], predicate: canTakeTags }, (data) =>
      withTags(data, new Map([['a', [tag('new')]]]))
    )
  client.setQueryData(key('left'), loaded(page('a')))
  client.setQueryData(key('shown'), loaded(page('a')))
  await client.invalidateQueries({ queryKey: key('left') })
  write()
  assert.equal(client.getQueryState(key('left'))?.isInvalidated, true)
  assert.equal(client.getQueryData<InfiniteData<ExploreResponse>>(key('shown'))?.pages[0].images[0].tags[0].name, 'new')

  // After a failed next page, the gallery on screen still gets the tags
  const stop = new InfiniteQueryObserver(client, {
    queryKey: key('left'),
    queryFn: () => page('a'),
    initialPageParam: 1,
    getNextPageParam: () => undefined,
    refetchOnMount: false,
  }).subscribe(() => {})
  write()
  stop()
  assert.equal(client.getQueryData<InfiniteData<ExploreResponse>>(key('left'))?.pages[0].images[0].tags[0].name, 'new')
  client.clear()
})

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

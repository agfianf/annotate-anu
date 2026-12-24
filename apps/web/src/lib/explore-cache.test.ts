import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InfiniteData } from '@tanstack/react-query'
import type { ExploreResponse, SharedImage } from './data-management-client.ts'
import { isLoadingMore, needsPagesAgain, withTags } from './explore-cache.ts'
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

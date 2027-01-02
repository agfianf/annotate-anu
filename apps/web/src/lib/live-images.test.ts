import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InfiniteQueryObserver, QueryClient, QueryObserver, type InfiniteData } from '@tanstack/react-query'
import type { ExploreResponse, ReviewVerdict, SharedImage, SidebarAggregationResponse, Tag } from './data-management-client.ts'
import { COUNTS_QUERY_KEY, EXPLORE_QUERY_KEY, OBJECTS_QUERY_KEY } from './explore-cache.ts'
import { filterContractKey, type ImageFilterContract } from './explore-filter-contract.ts'
import { dropNews, dropSavedNews, findImages, holdNews, mergePages, nextPage, settleNews, stillMatches, whichLeft, withAddedTags, withChanges, withoutObjectsOf, writeImages, type ImageChange } from './live-images.ts'

const tag = (id: string, category_id: string | null = null) => ({ id, name: id, category_id }) as Tag
const image = (id: string, review_state: ReviewVerdict | null = null, ...tags: string[]) => ({ id, review_state, tags: tags.map((name) => tag(name)) }) as SharedImage
const page = (images: SharedImage[], total: number, number = 1, page_size = 3) => ({ images, total, page: number, page_size, filters_applied: {} }) as ExploreResponse
const loaded = (...pages: ExploreResponse[]): InfiniteData<ExploreResponse> => ({ pages, pageParams: pages.map((_, index) => index + 1) })
const ids = (data: InfiniteData<ExploreResponse> | undefined) => data!.pages.map(({ images }) => images.map(({ id }) => id).join(''))
const change = (...changes: [string, ImageChange][]) => new Map(changes)
const unseen: ImageFilterContract = { review: ['unreviewed'] }

test('the filters about verdicts and tags mean what they mean on the server', () => {
  const both = image('a', 'good', 'x', 'y')
  const cases: [ImageFilterContract, SharedImage, boolean][] = [
    [{}, both, true],
    [unseen, image('a'), true],
    [unseen, both, false],
    [{ review: ['unreviewed', 'good'] }, both, true],
    [{ tag_ids: ['x', 'z'] }, both, true],
    [{ tag_ids: ['x', 'z'], include_match_mode: 'AND' }, both, false],
    [{ tag_ids: ['x', 'y'], include_match_mode: 'AND' }, both, true],
    [{ excluded_tag_ids: ['x', 'z'] }, both, false],
    [{ excluded_tag_ids: ['x', 'z'], exclude_match_mode: 'AND' }, both, true],
    [{ excluded_tag_ids: ['x', 'y'], exclude_match_mode: 'AND' }, both, false],
    [{ tag_ids: ['x'], review: ['needs_fix'] }, both, false],
  ]
  for (const [filters, one, expected] of cases) assert.equal(stillMatches(filters, one), expected, JSON.stringify(filters))
})

test('an image that stops matching leaves, the number follows, and the others keep their objects', () => {
  const data = loaded(page([image('a'), image('b'), image('c')], 5), page([image('d'), image('e')], 5, 2))
  const { data: after } = withChanges(data, change(['b', { review_state: 'good' }]), unseen)
  assert.deepEqual(ids(after), ['ac', 'de'])
  assert.deepEqual(after.pages.map(({ total }) => total), [4, 4])
  assert.equal(after.pages[0].images[1], data.pages[0].images[2])
  const { data: unfiltered } = withChanges(data, change(['b', { review_state: 'good' }]), {})
  assert.equal(unfiltered.pages[0].images[1].review_state, 'good')
  assert.equal(unfiltered.pages[1], data.pages[1])
  assert.equal(withChanges(data, change(['b', { review_state: null }]), unseen).data, data)
})

test('images come back to their places, in whatever order they left', () => {
  const data = loaded(page([image('a'), image('b'), image('c')], 4), page([image('d')], 4, 2))
  for (const order of ['bc', 'cb', 'ab', 'ba', 'dca']) {
    const left = new Map()
    let now = data
    for (const id of order) now = withChanges(now, change([id, { review_state: 'good' }]), unseen, left).data
    now = withChanges(now, new Map([...order].map((id) => [id, { review_state: null }])), unseen, left).data
    assert.equal(ids(now).join(''), 'abcd', `After ${order} left`)
    assert.equal(now.pages[0].total, 4)
    assert.equal(left.size, 0)
  }
  // One after the other, the first to leave first
  const left = new Map()
  let now = data
  for (const review_state of ['good', null] as const) for (const id of 'bca') now = withChanges(now, change([id, { review_state }]), unseen, left).data
  assert.equal(ids(now).join(''), 'abcd')
})

test('an image that is nowhere to be found is for the server to place', () => {
  assert.equal(withChanges(loaded(page([image('a')], 1)), change(['x', { review_state: null }]), unseen).isUnsure, true)
})

test('a new tag takes the place of the one of its group, and stands beside those without a group', () => {
  const now = [tag('day', 'light'), tag('blurred', 'none')]
  const names = (tags: Tag[]) => tags.map(({ name }) => name)
  assert.deepEqual(names(withAddedTags(now, [tag('night', 'light'), tag('dirty', 'none')], new Set([null, 'none']))), ['blurred', 'night', 'dirty'])
  assert.deepEqual(names(withAddedTags(now, [tag('day', 'light')], new Set([null, 'none']))), ['blurred', 'day'])
})

test('the next page is the one with the first image that is missing', () => {
  const [full, second] = [page([image('a'), image('b'), image('c')], 7), page([image('d'), image('e'), image('f')], 7, 2)]
  assert.equal(nextPage(full, [full]), 2)
  assert.equal(nextPage(second, [full, second]), 3)
  const short = page([image('a')], 5)
  assert.equal(nextPage(short, [short]), 1)
  const empty = page([], 4)
  assert.equal(nextPage(empty, [empty]), 1)
  assert.equal(nextPage(page([], 0), [page([], 0)]), undefined)
  // Nothing new in it: go on, and stop at the end
  const repeated = { ...page([], 5), is_repeat: true }
  assert.equal(nextPage(repeated, [short, repeated]), 2)
  assert.equal(nextPage({ ...repeated, page: 2 }, [short, repeated]), undefined)
})

test('a page that overlaps gives only what is new, and the rest keeps its objects', () => {
  const first = page([image('a'), image('c')], 4)
  const merged = mergePages('overlap', unseen, loaded(first), loaded(first, page([image('a'), image('c'), image('d')], 4)))
  assert.deepEqual(ids(merged), ['ac', 'd'])
  assert.equal(merged.pages[0], first)
  const moved = mergePages('overlap', unseen, loaded(first), loaded(page([image('c'), image('d')], 2)))
  assert.equal(moved.pages[0].images[0], first.images[1])
  const again = loaded(first)
  assert.equal(mergePages('overlap', unseen, again, loaded(page([image('a'), image('c')], 4))), again)
  assert.equal(mergePages('overlap', unseen, loaded(first), loaded(first, page([image('c')], 4))).pages[1].is_repeat, true)
})

test('an old answer does not bring back an image that got its verdict meanwhile', () => {
  const answer = () => loaded(page([image('a'), image('b')], 2))
  holdNews('news', 'review_state', change(['a', { review_state: 'good' }]))
  settleNews('news', 'review_state')
  assert.deepEqual(ids(mergePages('news', unseen, undefined, answer())), ['b'])
  assert.deepEqual(ids(mergePages('another project', unseen, undefined, answer())), ['ab'])
  dropNews('news', 'review_state', ['a'])
  assert.deepEqual(ids(mergePages('news', unseen, undefined, answer())), ['ab'])
})

test('what was saved here gives way once something was stored elsewhere, and what is on its way does not', () => {
  const answer = () => loaded(page([image('a', 'good'), image('b', 'good')], 2))
  const verdicts = () => mergePages('stored', {}, undefined, answer()).pages[0].images.map(({ review_state }) => review_state)
  holdNews('stored', 'review_state', change(['a', { review_state: 'needs_fix' }]))
  settleNews('stored', 'review_state')
  holdNews('stored', 'review_state', change(['b', { review_state: 'needs_fix' }]))
  assert.deepEqual(verdicts(), ['needs_fix', 'needs_fix'])
  dropSavedNews()
  assert.deepEqual(verdicts(), ['good', 'needs_fix'])
  dropNews('stored', 'review_state', ['b'])
})

test('an image that came back with an answer of the server did not leave', () => {
  const client = new QueryClient()
  const queryKey = [EXPLORE_QUERY_KEY, '1', filterContractKey(unseen)]
  client.setQueryData(queryKey, loaded(page([image('a'), image('b')], 2)))
  const stop = new InfiniteQueryObserver(client, { queryKey, queryFn: () => new Promise<never>(() => {}), staleTime: Infinity, initialPageParam: 1, getNextPageParam: () => undefined }).subscribe(() => {})
  writeImages(client, '1', change(['a', { review_state: 'good' }], ['b', { review_state: 'good' }]))
  assert.deepEqual([...whichLeft(client, '1', ['a', 'b', 'c'])], ['a', 'b'])
  client.setQueryData(queryKey, loaded(page([image('a')], 1)))
  assert.deepEqual([...whichLeft(client, '1', ['a', 'b', 'c'])], ['b'])
  stop()
  client.clear()
})

test('the objects of an image that left go with it', () => {
  const objects = (...of: string[]) => of.map((image_id, index) => ({ id: `${image_id}${index}`, image_id }))
  const data = { pages: [{ objects: objects('a', 'a', 'b'), total: 9, image_total: 4, page: 1, page_size: 3 }], pageParams: [1] } as never
  const { pages: [after] } = withoutObjectsOf(data, new Set(['a']))
  assert.deepEqual([after.objects.length, after.total, after.image_total], [1, 7, 3])
  assert.equal(withoutObjectsOf(data, new Set(['x'])), data)
})

test('one change reaches the list on the screen, the counts and the objects, and its undo too', () => {
  const client = new QueryClient()
  const key = (name: string, filters: ImageFilterContract) => [name, '1', filterContractKey(filters)]
  const [shown, left, elsewhere] = [key(EXPLORE_QUERY_KEY, unseen), key(EXPLORE_QUERY_KEY, { review: ['good'] }), [EXPLORE_QUERY_KEY, '2', filterContractKey(unseen)]]
  const images = () => loaded(page([image('a', null, 'x'), image('b')], 2))
  client.setQueryData(shown, images())
  client.setQueryData(left, loaded(page([], 0)))
  client.setQueryData(elsewhere, images())
  const counts = { total_images: 9, filtered_images: 2, tags: [{ id: 'x', count: 1 }], review: { unreviewed: 2, good: 0, needs_fix: 0 } } as unknown as SidebarAggregationResponse
  client.setQueryData(key(COUNTS_QUERY_KEY, unseen), counts)
  client.setQueryData(key(OBJECTS_QUERY_KEY, unseen), { pages: [{ objects: [{ id: 'o', image_id: 'a' }], total: 1, image_total: 1, page: 1, page_size: 200 }], pageParams: [1] })
  const still = { queryFn: () => new Promise<never>(() => {}), staleTime: Infinity }
  const stops = [
    new InfiniteQueryObserver(client, { ...still, queryKey: shown, initialPageParam: 1, getNextPageParam: () => undefined }).subscribe(() => {}),
    new QueryObserver(client, { ...still, queryKey: key(COUNTS_QUERY_KEY, unseen) }).subscribe(() => {}),
  ]
  const numbers = () => {
    const now = client.getQueryData<SidebarAggregationResponse>(key(COUNTS_QUERY_KEY, unseen))!
    return [now.filtered_images, now.review.unreviewed, now.review.good, now.tags[0].count]
  }

  const { after } = writeImages(client, '1', change(['a', { review_state: 'good' }]))
  assert.equal(after.get('a')!.review_state, 'good')
  assert.deepEqual(ids(client.getQueryData(shown)), ['b'])
  assert.deepEqual(ids(client.getQueryData(elsewhere)), ['ab'])
  // The counts are about the images that match, so a good one is in none of them
  assert.deepEqual(numbers(), [1, 1, 0, 0])
  assert.equal(client.getQueryData<{ pages: { objects: unknown[] }[] }>(key(OBJECTS_QUERY_KEY, unseen))!.pages[0].objects.length, 0)
  assert.equal(findImages(client, '1', ['a']).get('a')!.review_state, 'good')

  const objectsKey = key(OBJECTS_QUERY_KEY, unseen)
  assert.equal(writeImages(client, '1', change(['a', { review_state: null }])).isUnsure, false, 'Nobody looks at the objects')
  writeImages(client, '1', change(['a', { review_state: 'good' }]))
  stops.push(new InfiniteQueryObserver(client, { ...still, queryKey: objectsKey, initialPageParam: 1, getNextPageParam: () => undefined }).subscribe(() => {}))
  const back = writeImages(client, '1', change(['a', { review_state: null }]))
  assert.deepEqual(ids(client.getQueryData(shown)), ['ab'])
  assert.deepEqual(numbers(), [2, 2, 0, 1])
  assert.equal(back.isUnsure, true, 'Its objects have to be read again')
  stops.forEach((stop) => stop())
  client.clear()
})

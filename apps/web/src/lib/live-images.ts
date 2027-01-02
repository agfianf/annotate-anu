/**
 * Keeps the lists of Explore true while somebody works in them: an image that stops matching the filters leaves at once, and comes back when the change is undone or could not be saved. Nothing here waits for the server.
 *
 * Only what can change inside of Explore is looked at, the verdict and the tags. An image that is in a list already meets all the other filters.
 */

import { replaceEqualDeep, type InfiniteData, type Query, type QueryClient } from '@tanstack/react-query'
import type { ExploreResponse, ReviewState, SharedImage, SidebarAggregationResponse, Tag } from './data-management-client'
import { canTakeChanges, COUNTS_QUERY_KEY, EXPLORE_QUERY_KEY, OBJECTS_QUERY_KEY } from './explore-cache.ts'
import type { ImageFilterContract } from './explore-filter-contract'
import type { ExploreObjects } from './object-crops'

/** What is new about an image. */
export type ImageChange = Partial<Pick<SharedImage, 'review_state' | 'tags'>>
export type ImageChanges = ReadonlyMap<string, ImageChange>
type Pages = InfiniteData<ExploreResponse>
type Filters = Pick<ImageFilterContract, 'review' | 'tag_ids' | 'excluded_tag_ids' | 'include_match_mode' | 'exclude_match_mode'>

const filtersOf = (queryKey: readonly unknown[]) => JSON.parse(String(queryKey[2])) as Filters

const stateOf = ({ review_state }: Pick<SharedImage, 'review_state'>): ReviewState => review_state ?? 'unreviewed'

/** The same rules as `_apply_filters` in the API. */
export function stillMatches(filters: Filters, image: Pick<SharedImage, 'review_state' | 'tags'>): boolean {
  const { review, tag_ids: wanted, excluded_tag_ids: unwanted } = filters
  if (review?.length && !review.includes(stateOf(image))) return false
  const has = (id: string) => image.tags.some((tag) => tag.id === id)
  if (unwanted?.length && (filters.exclude_match_mode === 'AND' ? unwanted.every(has) : unwanted.some(has))) return false
  return !wanted?.length || (filters.include_match_mode === 'AND' ? wanted.every(has) : wanted.some(has))
}

function changed(image: SharedImage, change: ImageChange): SharedImage {
  const isOtherVerdict = 'review_state' in change && (change.review_state ?? null) !== (image.review_state ?? null)
  const tags = change.tags && replaceEqualDeep(image.tags, change.tags)
  if (!isOtherVerdict && (!tags || tags === image.tags)) return image
  return { ...image, ...(tags && { tags }), ...(isOtherVerdict && { review_state: change.review_state, reviewed_by_name: null }) }
}

/** The tags of an image after some are added. A group has one tag on an image, so a new one takes the place of the old one. Only the tags without a group stand beside each other. */
export function withAddedTags(tags: readonly Tag[], added: readonly Tag[], ungrouped: ReadonlySet<string | null>): Tag[] {
  return added.reduce<Tag[]>((now, tag) => [...now.filter(({ id, category_id }) => id !== tag.id && (ungrouped.has(tag.category_id) || category_id !== tag.category_id)), tag], [...tags])
}

/** An image that left a list, and the one that was before it. */
type Left = Map<string, { image: SharedImage; after: string | null }>

interface Written {
  data: Pages
  /** What changed, by id, as it was and as it is. */
  pairs: Map<string, { before: SharedImage; after: SharedImage }>
  /** Some images are not in this list and did not leave it here, so only the server knows whether they belong in it. */
  isUnsure: boolean
}

/** The loaded pages after these changes. What stays the same keeps its object, so that only the changed tiles are drawn again. */
export function withChanges(data: Pages, changes: ImageChanges, filters: Filters, left: Left = new Map()): Written {
  const pairs: Written['pairs'] = new Map()
  const found = new Set<string>()
  let removed = 0
  let previous: string | null = null
  let pages = data.pages.map((page) => {
    let isSame = true
    const images = page.images.flatMap((image) => {
      const before = previous
      previous = image.id
      const change = changes.get(image.id)
      if (!change) return [image]
      found.add(image.id)
      const next = changed(image, change)
      if (next === image) return [image]
      isSame = false
      pairs.set(image.id, { before: image, after: next })
      if (stillMatches(filters, next)) return [next]
      // To the end, because the order says who left first
      left.delete(image.id)
      left.set(image.id, { image: next, after: before })
      removed++
      return []
    })
    return isSame ? page : { ...page, images }
  })

  const returning = [...left.keys()].filter((id) => changes.has(id) && !found.has(id))
  for (const id of returning) {
    const { image, after } = left.get(id)!
    found.add(id)
    const next = changed(image, changes.get(id)!)
    if (next !== image) pairs.set(id, { before: image, after: next })
    if (!stillMatches(filters, next)) {
      left.set(id, { image: next, after })
      continue
    }
    pages = withImageAfter(pages, next, after, left)
    // Those that left later from behind the same image were behind this one before
    const order = [...left.keys()]
    for (const other of order.slice(order.indexOf(id) + 1)) {
      const entry = left.get(other)!
      if (entry.after === after) left.set(other, { ...entry, after: id })
    }
    left.delete(id)
    removed--
  }

  const isUnsure = [...changes.keys()].some((id) => !found.has(id))
  if (removed !== 0) pages = pages.map((page) => ({ ...page, total: Math.max(0, page.total - removed), is_repeat: undefined }))
  return { data: pages.every((page, index) => page === data.pages[index]) ? data : { ...data, pages }, pairs, isUnsure }
}

function withImageAfter(pages: ExploreResponse[], image: SharedImage, after: string | null, left: Left): ExploreResponse[] {
  const placeOf = (id: string) => {
    for (const [page, { images }] of pages.entries()) {
      const index = images.findIndex((other) => other.id === id)
      if (index >= 0) return { page, index: index + 1 }
    }
    return null
  }
  // The one before it may have left as well, and then the one before that counts
  const asked = new Set<string>()
  let place: ReturnType<typeof placeOf> = null
  while (after !== null && !(place = placeOf(after)) && !asked.has(after)) {
    asked.add(after)
    after = left.get(after)?.after ?? null
  }
  const { page: target, index } = place ?? { page: 0, index: 0 }
  return pages.map((page, number) => (number === target ? { ...page, images: [...page.images.slice(0, index), image, ...page.images.slice(index)] } : page))
}

/** The counts of the sidebar after these changes, until the server has counted again. */
export function withChangedCounts(counts: SidebarAggregationResponse, filters: Filters, pairs: Written['pairs']): SidebarAggregationResponse {
  const review = counts.review && { ...counts.review }
  const ofTag = new Map<string, number>()
  let found = 0
  const count = (image: SharedImage, by: 1 | -1) => {
    if (!stillMatches(filters, image)) return
    found += by
    if (review) review[stateOf(image)] = Math.max(0, review[stateOf(image)] + by)
    for (const { id } of image.tags) ofTag.set(id, (ofTag.get(id) ?? 0) + by)
  }
  for (const { before, after } of pairs.values()) {
    count(before, -1)
    count(after, 1)
  }
  return {
    ...counts,
    review,
    filtered_images: Math.max(0, counts.filtered_images + found),
    tags: counts.tags.map((tag) => (ofTag.get(tag.id) ? { ...tag, count: Math.max(0, tag.count + ofTag.get(tag.id)!) } : tag)),
  }
}

/** The single objects without those of images that left. */
export function withoutObjectsOf(data: InfiniteData<ExploreObjects>, gone: ReadonlySet<string>): InfiniteData<ExploreObjects> {
  const lost = data.pages.flatMap(({ objects }) => objects.filter(({ image_id }) => gone.has(image_id)))
  if (lost.length === 0) return data
  const images = new Set(lost.map(({ image_id }) => image_id)).size
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      total: Math.max(0, page.total - lost.length),
      image_total: Math.max(0, page.image_total - images),
      objects: page.objects.some(({ image_id }) => gone.has(image_id)) ? page.objects.filter(({ image_id }) => !gone.has(image_id)) : page.objects,
    })),
  }
}

/** What left each list, for the way back. Gone with the list. */
const leftOf = new WeakMap<object, Left>()
function leftFrom(query: object): Left {
  const left = leftOf.get(query) ?? new Map()
  leftOf.set(query, left)
  return left
}

const galleries = (client: QueryClient, projectId: string) => client.getQueryCache().findAll({ queryKey: [EXPLORE_QUERY_KEY, projectId] }) as unknown as Query<Pages>[]

/** These images as they are on the screen, or as they were when they left it. */
export function findImages(client: QueryClient, projectId: string, ids: Iterable<string>): Map<string, SharedImage> {
  const wanted = new Set(ids)
  const found = new Map<string, SharedImage>()
  for (const query of galleries(client, projectId)) {
    if (!query.isActive()) continue
    for (const [id, { image }] of leftFrom(query)) if (wanted.has(id)) found.set(id, image)
    for (const { images } of query.state.data?.pages ?? []) for (const image of images) if (wanted.has(image.id)) found.set(image.id, image)
  }
  return found
}

/** Which of these images are not in the list on the screen because they left it. One that came back with an answer of the server is there again. */
export function whichLeft(client: QueryClient, projectId: string, ids: Iterable<string>): Set<string> {
  const gone = new Set<string>()
  for (const query of galleries(client, projectId)) {
    if (!query.isActive()) continue
    const left = leftFrom(query)
    for (const id of ids) if (left.has(id)) gone.add(id)
    for (const { images } of query.state.data?.pages ?? []) for (const { id } of images) gone.delete(id)
  }
  return gone
}

export interface WriteResult {
  /** The changed images of the list on the screen, as they are now. */
  after: Map<string, SharedImage>
  /** Something may belong into a list now that the browser does not have. Only the server can say, once it has the changes. */
  isUnsure: boolean
}

/** Writes changes into everything that Explore has loaded: the images, their number, the counts beside them and the single objects. */
export function writeImages(client: QueryClient, projectId: string, changes: ImageChanges): WriteResult {
  const pairs: Written['pairs'] = new Map()
  let isUnsure = false
  for (const query of galleries(client, projectId)) {
    if (!query.state.data || !canTakeChanges(query)) continue
    const filters = filtersOf(query.queryKey)
    const written = withChanges(query.state.data, changes, filters, leftFrom(query))
    if (written.data !== query.state.data) client.setQueryData(query.queryKey, written.data)
    if (!query.isActive()) continue
    for (const [id, pair] of written.pairs) pairs.set(id, pair)
    isUnsure ||= written.isUnsure && !!(filters.review?.length || filters.tag_ids?.length || filters.excluded_tag_ids?.length)
  }
  if (pairs.size === 0) return { after: new Map(), isUnsure }

  const counted = { queryKey: [COUNTS_QUERY_KEY, projectId], type: 'active' as const }
  // An answer from before the change would bring the old numbers back for a moment. They are asked for again once the change is saved.
  void client.cancelQueries({ ...counted, predicate: ({ state }) => state.data !== undefined && state.fetchStatus !== 'idle' })
  for (const { queryKey } of client.getQueryCache().findAll(counted)) {
    client.setQueryData<SidebarAggregationResponse>(queryKey, (counts) => counts && withChangedCounts(counts, filtersOf(queryKey), pairs))
  }

  for (const query of client.getQueryCache().findAll({ queryKey: [OBJECTS_QUERY_KEY, projectId] })) {
    const { queryKey } = query
    const filters = filtersOf(queryKey)
    const gone = new Set([...pairs].filter(([, { after }]) => !stillMatches(filters, after)).map(([id]) => id))
    // One that nobody looks at is read again when somebody does
    if (query.isActive()) isUnsure ||= [...pairs.values()].some(({ before, after }) => !stillMatches(filters, before) && stillMatches(filters, after))
    const data = client.getQueryData<InfiniteData<ExploreObjects>>(queryKey)
    const next = data && withoutObjectsOf(data, gone)
    if (next === data) continue
    client.setQueryData(queryKey, next)
    // The places of its next page count without them
    void client.invalidateQueries({ queryKey, exact: true, refetchType: 'none' })
  }
  return { after: new Map([...pairs].map(([id, { after }]) => [id, after])), isUnsure }
}

/** An answer that was asked for before a verdict was saved can arrive this long after it. Until then, ours is the newer one. */
const NEWS_MS = 15_000
type Field = keyof ImageChange
interface News { change: ImageChange; at: number; until: number }

/** What somebody changed here and the server may not know yet, by project, field and image. Pages that arrive are corrected with it before anybody sees them. */
const news = new Map<string, Map<string, News>>()
const newsOf = (projectId: string, field: Field) => {
  const key = `${projectId} ${field}`
  const known = news.get(key) ?? new Map<string, News>()
  news.set(key, known)
  return known
}
const FIELDS: Field[] = ['review_state', 'tags']

export function holdNews(projectId: string, field: Field, changes: ImageChanges): void {
  const held = newsOf(projectId, field)
  for (const [id, change] of changes) held.set(id, { change, at: Date.now(), until: Infinity })
}

/** All of them are saved. */
export function settleNews(projectId: string, field: Field): void {
  for (const item of newsOf(projectId, field).values()) item.until = Math.min(item.until, Date.now() + NEWS_MS)
}

/** The server knows better about these, or about everything that was changed up to a time. */
export function dropNews(projectId: string, field: Field, which: Iterable<string> | { upTo: number }): void {
  const held = newsOf(projectId, field)
  if ('upTo' in which) for (const [id, { at }] of held) { if (at <= which.upTo) held.delete(id) }
  else for (const id of which) held.delete(id)
}

/** Annotations or verdicts were stored somewhere else, in a set for example, and may be newer than what was saved here. Only what is still on its way stays. */
export function dropSavedNews(): void {
  for (const held of news.values()) for (const [id, { until }] of held) if (until !== Infinity) held.delete(id)
}

function currentNews(projectId: string): Map<string, ImageChange> {
  const now = Date.now()
  const changes = new Map<string, ImageChange>()
  for (const field of FIELDS) {
    const held = newsOf(projectId, field)
    for (const [id, { change, until }] of held) {
      if (until < now) held.delete(id)
      else changes.set(id, { ...changes.get(id), ...change })
    }
  }
  return changes
}

/**
 * What a list keeps when pages arrive for it. An image that is there already keeps its object, wherever it moved to, and a page that overlaps with the ones before it gives only what is new.
 */
export function mergePages(projectId: string, filters: Filters, before: Pages | undefined, arrived: Pages): Pages {
  const old = new Map(before?.pages.flatMap(({ images }) => images.map((image) => [image.id, image] as const)))
  const seen = new Set<string>()
  const pages = arrived.pages.map((page, number) => {
    const images = page.images
      .filter(({ id }) => !seen.has(id) && seen.add(id))
      .map((image) => (old.has(image.id) ? replaceEqualDeep(old.get(image.id)!, image) : image))
    const earlier = before?.pages[number]
    if (earlier && earlier.total === page.total && earlier.page === page.page && earlier.images.length === images.length && images.every((image, index) => image === earlier.images[index])) return earlier
    return { ...page, images, is_repeat: page.is_repeat || (page.images.length > 0 && images.length === 0) || undefined }
  })
  const changes = currentNews(projectId)
  const merged = changes.size > 0 ? withChanges({ ...arrived, pages }, changes, filters).data.pages : pages
  if (before && before.pages.length === merged.length && merged.every((page, index) => page === before.pages[index])) return before
  return { ...arrived, pages: merged }
}

/**
 * The page with the first image that is missing. It follows from how many are loaded and not from how many pages, because images leave the list: after 22 of the first 100 left, the server has 22 others in the first page. Those that are loaded already come with them and are left out again.
 */
export function nextPage(lastPage: ExploreResponse, pages: ExploreResponse[]): number | undefined {
  const loaded = pages.reduce((sum, { images }) => sum + images.length, 0)
  if (loaded >= lastPage.total) return undefined
  const next = Math.floor(loaded / lastPage.page_size) + 1
  // Somebody else changed the order meanwhile. Asking for the same page again would never end.
  if (lastPage.is_repeat && next <= lastPage.page) return lastPage.page * lastPage.page_size < lastPage.total ? lastPage.page + 1 : undefined
  return next
}

import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { setById, type AnnotateSet } from './annotate-set'
import { imagesApi, setsApi, type ResolvedSet, type SetRequest } from './api-client'
import { prefetchImage } from '../hooks/useAuthenticatedImage'
import { imageAnnotationsQuery } from './queries'
import { retried } from './retry'

export class SetIsGone extends Error {
  constructor() { super('A set is kept for 14 days in the browser it was made in, and each project has one. This one was finished, is too old, or another one took its place.') }
}

/** In the order of the set, which a later look at the server must not change. */
export function inOrderOf({ entries }: AnnotateSet, resolved: ResolvedSet): ResolvedSet {
  const place = new Map(entries.map(({ jobImageId }, i) => [jobImageId, i]))
  return { ...resolved, images: resolved.images.filter(({ id }) => place.has(id)).sort((a, b) => place.get(a.id)! - place.get(b.id)!) }
}

const SETS = 'annotate-set'
const WANTED = 'wanted-set'

/** What the server knows of the images of a kept set. Explore puts it here when it makes one, and a reload asks again. It does not grow old while the page is open. */
export const setQuery = (setId: string) =>
  queryOptions({
    queryKey: [SETS, setId],
    queryFn: async () => {
      const set = setById(setId)
      if (!set) throw new SetIsGone()
      return inOrderOf(set, await retried(() => setsApi.resolve(set.projectId, { job_image_ids: set.entries.map(({ jobImageId }) => jobImageId) })))
    },
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

/** After a visit to a set: the numbers of annotations and what may be edited can be others by the next one. */
export function outdateSets(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: [SETS] })
  void client.invalidateQueries({ queryKey: [WANTED] })
}

/** The images that a set would have. Asked for when the pointer comes to the button, so that the click has the answer at once. Only reads. */
export const wantedSetQuery = (projectId: string, request: SetRequest) =>
  queryOptions({ queryKey: [WANTED, projectId, request], queryFn: () => retried(() => setsApi.resolve(projectId, request)), staleTime: 10_000, gcTime: 30_000, retry: false })

/** What the page shows first, asked for before it is there. */
export function prefetchFirstOf(client: QueryClient, { images }: ResolvedSet, imageId?: string): void {
  const first = images.find(({ id }) => id === imageId) ?? images[0]
  if (!first) return
  void client.prefetchQuery(imageAnnotationsQuery(first.id))
  prefetchImage(imagesApi.getImageUrl(first.s3_key, String(first.job_id), first.id))
}

export async function prefetchSet(client: QueryClient, setId: string, imageId?: string): Promise<void> {
  if (!setById(setId)) return
  const resolved = await client.fetchQuery(setQuery(setId)).catch(() => null)
  if (resolved) prefetchFirstOf(client, resolved, imageId)
}

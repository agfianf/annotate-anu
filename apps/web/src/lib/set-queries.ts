import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { addressOfSet, idOfSet, projectOfSet } from './annotate-set'
import { imagesApi, setsApi, type SetImage, type SetInfo, type SetRequest } from './api-client'
import { prefetchImage } from '../hooks/useAuthenticatedImage'
import { tellTabsOfSets } from './other-tabs'
import { imageAnnotationsQuery } from './queries'
import { retried } from './retry'

/** An address that no set on the server can have. */
export class SetIsGone extends Error {
  constructor() { super('This set was only in the browser it was made in. There, the list of sets in Explore offers to move it to the project.') }
}

const LIST = 'sets'
const CONTENT = 'annotate-set'
const WANTED = 'wanted-set'
/** Others make sets and add to them while the page is open. */
const ASKED_EVERY_MS = 60_000

const partsOf = (address: string) => {
  const projectId = projectOfSet(address), id = idOfSet(address)
  if (projectId === null || id === null) throw new SetIsGone()
  return { projectId, id }
}

/** The sets of a project, the newest first, with those in the archive. */
export const setsQuery = (projectId: string) =>
  queryOptions({
    queryKey: [LIST, projectId],
    queryFn: () => retried(() => setsApi.list(projectId)),
    staleTime: 5_000, refetchOnWindowFocus: true, refetchInterval: ASKED_EVERY_MS, retry: false,
  })

/** A set with its images. It does not grow old while its page is open, because a list that changes by itself would take images away from under somebody. */
export const setQuery = (address: string) =>
  queryOptions({
    queryKey: [CONTENT, address],
    queryFn: async () => {
      const { projectId, id } = partsOf(address)
      return retried(() => setsApi.read(projectId, id))
    },
    staleTime: Infinity, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  })

/** Asked again and again beside it, to tell that somebody changed the set. */
export const setInfoQuery = (address: string) =>
  queryOptions({
    queryKey: [LIST, 'info', address],
    queryFn: () => {
      const { projectId, id } = partsOf(address)
      return setsApi.info(projectId, id)
    },
    staleTime: 5_000, refetchOnWindowFocus: true, refetchInterval: ASKED_EVERY_MS, retry: false,
  })

/** What the server answered about sets after a change, for the lists on screen and the other tabs. Null for one that was deleted. */
export function keepSetInfos(client: QueryClient, projectId: string, changed: ReadonlyMap<string, SetInfo | null>): void {
  const { queryKey } = setsQuery(projectId)
  // An answer on its way may be from before
  void client.cancelQueries({ queryKey })
  client.setQueryData(queryKey, (old) => {
    if (!old) return old
    const known = new Set(old.sets.map(({ id }) => id))
    const added = [...changed.values()].filter((set) => set !== null && !known.has(set.id))
    const others = old.sets.map((one) => (changed.has(one.id) ? changed.get(one.id) : one))
    return { ...old, sets: [...added, ...others].filter((set) => !!set) }
  })
  for (const [id, set] of changed) {
    const address = addressOfSet({ project_id: Number(projectId), id })
    if (set) client.setQueryData(setInfoQuery(address).queryKey, set)
    client.removeQueries({ queryKey: setQuery(address).queryKey, type: 'inactive' })
  }
  tellTabsOfSets()
}

export const keepSetInfo = (client: QueryClient, projectId: string, setId: string, set: SetInfo | null): void => keepSetInfos(client, projectId, new Map([[setId, set]]))

/** What a maintainer chose, for the lists on screen and the other tabs. */
export function keepSetLimit(client: QueryClient, projectId: string, limit: number): void {
  const { queryKey } = setsQuery(projectId)
  void client.cancelQueries({ queryKey })
  client.setQueryData(queryKey, (old) => old && { ...old, limit })
  tellTabsOfSets()
}

/** After a change in another tab. */
export const outdateSetLists = (client: QueryClient): void => void client.invalidateQueries({ queryKey: [LIST] })

/** After a visit to a set: the numbers of annotations and what may be edited can be others by the next one. */
export function outdateSets(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: [CONTENT] })
  void client.invalidateQueries({ queryKey: [WANTED] })
  outdateSetLists(client)
}

/** The images that a set would have. Asked for when the pointer comes to the button, so that the first picture is there. Only reads. */
export const wantedSetQuery = (projectId: string, request: SetRequest) =>
  queryOptions({ queryKey: [WANTED, projectId, request], queryFn: () => retried(() => setsApi.resolve(projectId, request)), staleTime: 10_000, gcTime: 30_000, retry: false })

/** What the page shows first, asked for before it is there. */
export function prefetchFirstOf(client: QueryClient, { images }: { images: readonly SetImage[] }, imageId?: string): void {
  const first = images.find(({ id }) => id === imageId) ?? images[0]
  if (!first) return
  void client.prefetchQuery(imageAnnotationsQuery(first.id))
  prefetchImage(imagesApi.getImageUrl(first.s3_key, String(first.job_id), first.id))
}

export async function prefetchSet(client: QueryClient, address: string, imageId?: string): Promise<void> {
  const content = await client.fetchQuery(setQuery(address)).catch(() => null)
  if (content) prefetchFirstOf(client, content, imageId)
}

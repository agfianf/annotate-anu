/** Tabs of the app beside each other: a set opens in a tab of its own, and what is stored there shows in Explore when one comes back to it. */

import type { QueryClient } from '@tanstack/react-query'
import { EXPLORE_QUERY_KEY } from './explore-cache.ts'
import { dropSavedNews } from './live-images.ts'

/** What shows annotations somewhere else, and is out of date once some were stored. */
const SHOWS_ANNOTATIONS = ['review-items', 'previews', EXPLORE_QUERY_KEY, 'sidebar-aggregations', 'image-board', 'object-board', 'annotation-board'].map((key) => [key])

/** Quality, Explore and the small pictures show shapes too, and the number of open suggestions of a job changes with them. */
export function outdateAnnotations(client: QueryClient, jobIds: Iterable<string>): void {
  dropSavedNews()
  for (const queryKey of [...SHOWS_ANNOTATIONS, ...[...jobIds].map((jobId) => ['suggestions', jobId])]) {
    // A first answer still on its way may be from before this save, and would count as new
    const isFirst = ({ state }: { state: { data: unknown; fetchStatus: string } }) => state.data === undefined && state.fetchStatus === 'fetching'
    void client.cancelQueries({ queryKey, predicate: isFirst }).then(() => client.invalidateQueries({ queryKey }))
  }
}

let channel: BroadcastChannel | null | undefined
const channelOfTabs = () => (channel ??= typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('annotations-stored'))

/** Tells the other tabs that annotations or verdicts were stored, in these jobs as far as it was in jobs. */
export const tellOtherTabs = (jobIds: string[] = []): void => channelOfTabs()?.postMessage(jobIds)

/** While two tabs are beside each other, somebody who goes on annotating does not make the other one load after every shape. */
const RESTS_MS = 1500

/** Reads again what another tab changed: once somebody looks at this one, and not after every save. */
export function followOtherTabs(client: QueryClient): void {
  const changed = new Set<string>()
  let isDue = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const refresh = () => {
    clearTimeout(timer)
    if (!isDue || document.hidden) return
    isDue = false
    outdateAnnotations(client, changed)
    changed.clear()
  }
  channelOfTabs()?.addEventListener('message', ({ data }: MessageEvent<string[]>) => {
    data.forEach((jobId) => changed.add(jobId))
    isDue = true
    clearTimeout(timer)
    timer = setTimeout(refresh, RESTS_MS)
  })
  document.addEventListener('visibilitychange', refresh)
}

let setsChannel: BroadcastChannel | null | undefined
const channelOfSets = () => (setsChannel ??= typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('sets-changed'))

/** Somebody made, changed or deleted a temporary set here. */
export const tellTabsOfSets = (): void => channelOfSets()?.postMessage(null)

/** Also while nobody looks at this tab, which is when the page of a set can load again without being in the way. */
export function onSetsChanged(listener: () => void): () => void {
  channelOfSets()?.addEventListener('message', listener)
  return () => channelOfSets()?.removeEventListener('message', listener)
}

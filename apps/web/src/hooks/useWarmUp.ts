import { useEffect } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { prefetchProjectTab } from '../pages/projectTabs'

/** A page to load ahead. It has to survive `JSON.stringify`. */
export interface WarmTarget {
  to: string
  params?: Record<string, string>
  search?: Record<string, string>
}

/** Rows of a list whose pages are loaded ahead. */
export const WARM_ROWS = 8
const LOOK_AGAIN_MS = 100
/** What was loaded ahead this recently is not asked for again. */
const WARM_FOR_MS = 60_000
const warmedAt = new Map<string, number>()

const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true

/** At most this many requests go ahead at once, so that a click never queues behind a row of them. */
const AT_ONCE = 4

/** Whether the page on screen, whose queries have observers, waits for something or has failed. Loading ahead can ask for the same, which would replace its error, and the button in it, by a loading state. */
const isWaiting = (client: QueryClient) =>
  client.getQueryCache().getAll().some(query => query.getObserversCount() > 0 && (query.state.fetchStatus === 'fetching' || (query.state.status === 'error' && query.state.data === undefined)))

async function untilQuiet(client: QueryClient, isOver: () => boolean) {
  do await new Promise(resolve => setTimeout(resolve, LOOK_AGAIN_MS))
  while (!isOver() && (isWaiting(client) || client.isFetching() >= AT_ONCE))
}

/** Runs these one after the other, each once in a while and only while the page on screen waits for nothing. Somebody who asked the browser to save data gets none of it. */
async function whenQuiet(client: QueryClient, steps: { key: string; run: () => unknown }[], isOver: () => boolean) {
  if (savesData()) return
  for (const { key, run } of steps) {
    if (Date.now() - (warmedAt.get(key) ?? -Infinity) < WARM_FOR_MS) continue
    await untilQuiet(client, isOver)
    if (isOver()) return
    warmedAt.set(key, Date.now())
    try {
      await run()
    } catch {
      // A page that cannot be loaded says so when it is opened
    }
  }
}

/**
 * Loads the code and data of pages that are likely to be opened next, one after the other and only while the page on screen waits for nothing, so that opening them does not wait for the network.
 * The pages show what they have at once and ask for news behind it, as they do for any visited page.
 */
export function useWarmUp(targets: readonly WarmTarget[]) {
  const router = useRouter()
  const client = useQueryClient()
  const list = JSON.stringify(targets)

  useEffect(() => {
    let isOver = false
    const steps = (JSON.parse(list) as WarmTarget[]).map(target => ({
      key: JSON.stringify(target),
      run: () => router.preloadRoute(target as Parameters<typeof router.preloadRoute>[0]),
    }))
    void whenQuiet(client, steps, () => isOver)
    return () => { isOver = true }
  }, [list, router, client])
}

/** The same for the gallery of a project. The router does not load a page ahead that is open already, and the gallery is a tab of it. */
export function useWarmExplore(projectId: string, isNeeded: boolean) {
  const client = useQueryClient()
  useEffect(() => {
    if (!isNeeded) return
    let isOver = false
    void whenQuiet(client, [{ key: `explore ${projectId}`, run: () => prefetchProjectTab(client, projectId, 'explore') }], () => isOver)
    return () => { isOver = true }
  }, [client, projectId, isNeeded])
}

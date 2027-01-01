import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FilterMode } from '../components/sidebar/types'
import { suggestionsApi, type SuggestionDecision } from '../lib/api-client'
import { DEFAULT_PERCENT, inListOrder, isAtLeast, nextAfter } from '../lib/suggestions'
import type { Annotation, ImageData } from '../types/annotations'
import type { useAnnotationActions } from './useAnnotationActions'
import type { JobStorage } from './useJobStorage'

const NONE: string[] = []
const PERCENT_KEY = 'suggestionPercent'

/** A decision about the whole job, which can be undone in one step. */
export interface JobDecision {
  action: 'accept' | 'reject'
  ids: string[]
  images: number
}

function savedPercent(): number {
  const saved = Number(localStorage.getItem(PERCENT_KEY) ?? DEFAULT_PERCENT)
  return Number.isInteger(saved) && saved >= 0 && saved <= 100 ? saved : DEFAULT_PERCENT
}

/** What models suggest for the images of a job: which are chosen, from which confidence up they are worth accepting, and how many the whole job has. */
export function useSuggestions(storage: JobStorage, { accept, reject }: Pick<ReturnType<typeof useAnnotationActions>, 'accept' | 'reject'>, isReadOnly: boolean, deselect: () => void) {
  const { jobId, images, labels, currentImageId, loader, saveNow } = storage
  const store = storage.suggestions
  const queryClient = useQueryClient()
  const current = useSyncExternalStore(store.subscribe, () => store.get(currentImageId)) as Annotation[]
  const list = useMemo(() => inListOrder(current, labels), [current, labels])

  // Only what is still a suggestion for the image on screen can be chosen
  const [choice, setChoice] = useState<{ imageId: string | null; ids: string[] }>({ imageId: null, ids: NONE })
  const chosen = useMemo(() => {
    if (choice.imageId !== currentImageId || choice.ids.length === 0) return NONE
    const open = new Set(current.map(a => a.id))
    return choice.ids.every(id => open.has(id)) ? choice.ids : choice.ids.filter(id => open.has(id))
  }, [choice, currentImageId, current])

  /** The tab of the list. Null shows the suggestions as long as there are any. */
  const [tab, setTab] = useState<FilterMode | null>(null)

  const choose = useCallback((ids: string[]) => {
    setChoice({ imageId: currentImageId, ids })
    if (ids.length === 0) return
    setTab(null)
    deselect()
  }, [currentImageId, deselect])

  const [percent, setPercentState] = useState(savedPercent)
  const setPercent = useCallback((value: number) => {
    setPercentState(value)
    localStorage.setItem(PERCENT_KEY, String(value))
  }, [])
  const { above, below } = useMemo(() => {
    const above: string[] = [], below: string[] = []
    for (const suggestion of current) (isAtLeast(suggestion, percent) ? above : below).push(suggestion.id)
    return { above, below }
  }, [current, percent])

  /** Those that a search has left in the list. Null when there is none. */
  const listed = useRef<ReadonlySet<string> | null>(null)
  const setListed = useCallback((ids: ReadonlySet<string> | null) => { listed.current = ids }, [])
  const inList = () => list.filter(({ id }) => listed.current?.has(id) ?? true)

  /** Decides, and goes on to the next one when it was about a single one that was chosen. */
  const decide = (ids: readonly string[], how: (ids: readonly string[]) => void) => {
    if (ids.length === 0 || isReadOnly) return
    const next = ids.length === 1 && ids[0] === chosen[0] ? nextAfter(inList(), ids) : undefined
    how(ids)
    if (ids.some(id => chosen.includes(id))) setChoice({ imageId: currentImageId, ids: next ? [next] : NONE })
  }

  /** Keys work on the chosen ones, and choose the first when there is none. */
  const decideChosen = (how: (ids: readonly string[]) => void) => {
    if (chosen.length > 0) return decide(chosen, how)
    const [first] = inList()
    if (first) choose([first.id])
  }

  const { data: summary } = useQuery({
    queryKey: ['suggestions', jobId], queryFn: () => suggestionsApi.summary(jobId!), enabled: jobId !== null && images.length > 0, staleTime: 10_000,
  })
  const everything = useSyncExternalStore(store.subscribe, () => store.all())
  /** Open suggestions of each image: as on the page where it is loaded, which is ahead of the server, and as the server says elsewhere. */
  const counts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { id, jobImageId } of images) {
      const count = store.has(id) ? store.get(id).length : summary?.images[jobImageId ?? ''] ?? 0
      if (count > 0) counts.set(id, count)
    }
    return counts
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `everything` stands for what is in the store
  }, [images, summary, store, everything])
  const total = useMemo(() => [...counts.values()].reduce((sum, count) => sum + count, 0), [counts])

  const shownTab: FilterMode = tab === 'suggested' && total === 0 ? 'all' : tab ?? (current.length > 0 ? 'suggested' : 'all')

  const [lastDecision, setLastDecision] = useState<JobDecision | null>(null)

  /** The server has changed these job images, or null when it may be any of them, so what the page has of them is out of date. */
  const refresh = async (jobImageIds: string[] | null) => {
    for (const queryKey of [['suggestions', jobId], ['review-items'], ['previews']]) void queryClient.invalidateQueries({ queryKey })
    const changed = jobImageIds && new Set(jobImageIds)
    const isChanged = ({ jobImageId }: ImageData) => !!jobImageId && (!changed || changed.has(jobImageId))
    void loader.reload(images.filter(isChanged).map(({ id }) => id), currentImageId).catch(error => console.error('Failed to load annotations:', error))
    if (currentImageId) await loader.load(currentImageId).catch(() => {})
  }

  /** Accept or reject on every image of the job. */
  const decideOnJob = async (decision: SuggestionDecision) => {
    if (!jobId) return
    // The server decides on what it has, so it has to know first what was decided here
    await saveNow()
    const { ids, image_ids } = await suggestionsApi.decide(jobId, decision)
    setChoice({ imageId: null, ids: NONE })
    setLastDecision(ids.length > 0 ? { action: decision.action, ids, images: image_ids.length } : null)
    await refresh(image_ids)
  }

  /** Returns how many are open again. Labels that somebody has changed since stay. */
  const undoOnJob = async (): Promise<number> => {
    if (!jobId || !lastDecision) return 0
    await saveNow()
    const { ids, image_ids } = await suggestionsApi.reopen(jobId, lastDecision.ids)
    setLastDecision(null)
    setTab(null)
    await refresh(image_ids)
    return ids.length
  }

  return {
    /** Those of the image on screen. */
    onImage: current, chosen, choose, setListed,
    tab: shownTab,
    /** With suggestions on the image their tab opens by itself, so asking for it is no choice to remember. */
    setTab: (mode: FilterMode) => setTab(mode === 'suggested' && current.length > 0 ? null : mode),
    /** Those the model is less sure of are drawn pale, unless it does not say of any. */
    paleBelow: current.some(a => a.confidence !== undefined) ? percent : -1,
    percent, setPercent, above, below,
    acceptThese: (ids: readonly string[]) => decide(ids, accept), rejectThese: (ids: readonly string[]) => decide(ids, reject),
    acceptChosen: () => decideChosen(accept), rejectChosen: () => decideChosen(reject),
    /** Accept the chosen ones with another label. */
    acceptAs: (labelId: string) => decide(chosen, ids => accept(ids, labelId)),
    counts, total, lastDecision, decideOnJob, undoOnJob, refresh,
  }
}

export type Suggestions = ReturnType<typeof useSuggestions>

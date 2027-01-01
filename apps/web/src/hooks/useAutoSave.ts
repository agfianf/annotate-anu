/**
 * Saves annotation edits to the server at an interval, in the job of their image. The work is done by AnnotationSaver, and by a SaverGroup for a set with images of several jobs; this hook connects them to the page and to the browser's online, visibility and unload events.
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { AnnotationSaver, type SaverEvents, type SaveState } from '../lib/annotation-saver'
import { annotationsApi, getStoredUser, jobsApi } from '../lib/api-client'
import { EXPLORE_QUERY_KEY } from '../lib/explore-cache'
import { saverFor, unsavedEdits } from '../lib/job-savers'
import { SaverGroup, type GroupedImage, type Saving } from '../lib/saver-group'

export type { ImageSaveState, SaveState } from '../lib/annotation-saver'

export interface AutoSaveConfig {
  enabled: boolean
  intervalMs: number // Default: 5000 (5 seconds)
}

const CONFIG_KEY = 'autoSaveConfig'
/** Messages about saving replace each other, and the last one goes when saving works again. */
export const SAVE_NOTICE = 'saving'
const DEFAULT_CONFIG: AutoSaveConfig = { enabled: true, intervalMs: 5000 }
const NOTHING_TO_SAVE: SaveState = { phase: 'idle', pending: 0, lastSavedAt: null, error: null, images: new Map() }

/** While nobody is signed in, the edits of whoever was are still worth a warning; those of another user are not this one's to lose. */
function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (unsavedEdits(getStoredUser()?.id) > 0) event.preventDefault()
}
window.addEventListener('beforeunload', warnBeforeUnload)

/** Requests carry the session that this browser has at the moment, which another tab may have changed. */
function assertSignedIn(userId: string) {
  const current = getStoredUser()?.id
  if (current !== userId) throw new Error(current ? 'Somebody else is signed in now. Sign in as before to save these changes.' : 'You are signed out. Sign in again to save.')
}

const createSaver = (userId: string, jobId: string, config: AutoSaveConfig, onStored: () => void) => new AnnotationSaver({
  send: async (images, signal) => {
    assertSignedIn(userId)
    const answer = await jobsApi.syncAnnotations(jobId, { images }, signal)
    onStored()
    return answer
  },
  rows: async imageId => {
    assertSignedIn(userId)
    const { detections, segmentations } = await annotationsApi.getForImage(imageId)
    return [...detections, ...segmentations]
  },
}, config)

function readConfig(): AutoSaveConfig {
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(window.localStorage.getItem(CONFIG_KEY) ?? '{}') }
  } catch {
    return DEFAULT_CONFIG
  }
}

function subscribeOnline(listener: () => void) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

/** What shows annotations somewhere else, and is out of date once some were stored. */
const SHOWS_ANNOTATIONS = ['review-items', 'previews', EXPLORE_QUERY_KEY, 'sidebar-aggregations', 'image-board', 'object-board', 'annotation-board'].map(key => [key])

/**
 * @param jobId - the job that everything belongs to
 * @param images - the images of a set instead, each with its job. With neither, the annotations stay in this browser and nothing is sent.
 */
export function useAutoSave(jobId: string | null, images: readonly GroupedImage[] | null = null) {
  const [config, setConfig] = useState(readConfig)
  const [initialConfig] = useState(config)
  const [userId] = useState(() => getStoredUser()?.id ?? '')
  const queryClient = useQueryClient()
  const saver = useMemo((): Saving | null => {
    /** The same one on the page of the job and in every set, so that an edit is never sent twice and never forgotten. */
    const saverOf = (jobId: string) => saverFor(userId, jobId, () => createSaver(userId, jobId, initialConfig, () => {
      // Quality, Explore and the small pictures show shapes too, and the number of open suggestions changes with them. The last edits are often stored only after the user went back there
      for (const queryKey of [...SHOWS_ANNOTATIONS, ['suggestions', jobId]]) {
        // A first answer still on its way may be from before this save, and would count as new
        const isFirst = ({ state }: { state: { data: unknown; fetchStatus: string } }) => state.data === undefined && state.fetchStatus === 'fetching'
        void queryClient.cancelQueries({ queryKey, predicate: isFirst }).then(() => queryClient.invalidateQueries({ queryKey }))
      }
    }))
    return jobId !== null ? saverOf(jobId) : images?.length ? new SaverGroup(images, saverOf) : null
  }, [userId, jobId, images, initialConfig, queryClient])
  const state = useSyncExternalStore(
    useCallback((listener: () => void) => saver?.subscribe(listener) ?? (() => {}), [saver]),
    () => saver?.getState() ?? NOTHING_TO_SAVE,
  )
  const isOnline = useSyncExternalStore(subscribeOnline, () => navigator.onLine)

  useEffect(() => {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
    saver?.setOptions(config)
  }, [config, saver])

  // Finish saving after the page is left, and when the tab goes to the background.
  useEffect(() => {
    if (!saver) return
    // What an earlier visit left behind, perhaps because the session had expired, does not wait for the next retry
    saver.setOnline(navigator.onLine)
    const onHidden = () => { if (document.visibilityState === 'hidden') void saver.saveInBackground() }
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      saver.listen({})
      void saver.saveInBackground()
    }
  }, [saver])

  useEffect(() => {
    if (!saver) return
    const update = () => {
      saver.setOnline(navigator.onLine)
      if (navigator.onLine) toast.success('You are back online. Your changes are being saved.')
      else toast('You are offline. Your changes will be saved when you are back online.')
    }
    return subscribeOnline(update)
  }, [saver])

  const hasFailed = state.phase === 'error' || state.error !== null
  useEffect(() => {
    if (hasFailed) return () => { toast.dismiss(SAVE_NOTICE) }
  }, [hasFailed])

  const connect = useCallback((onCreated: SaverEvents['onCreated']) => {
    if (saver) saver.listen({ onCreated, onFailed: () => { toast.error('The annotations could not be saved. They are kept here and tried again.', { id: SAVE_NOTICE }) } })
  }, [saver])

  return { saver, state, isOnline, config, setConfig, connect }
}

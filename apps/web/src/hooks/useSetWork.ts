import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import toast from 'react-hot-toast'
import { archiveSet, keepOpened, nameOf, openedOf, projectOfSet, reasonOf, setById, subscribeToSets } from '../lib/annotate-set'
import { describeServiceError } from '../lib/api-error'
import { projectImagesApi } from '../lib/data-management-client'
import { outdateAnnotations, tellOtherTabs } from '../lib/other-tabs'
import { projectQuery } from '../lib/queries'
import { inRequests } from '../lib/review'
import { closeSetTab } from '../lib/set-tab'
import { annotationBounds, union } from '../components/canvas/geometry'
import type { CanvasView } from '../components/canvas/view'
import type { Annotation } from '../types/annotations'
import type { JobStorage } from './useJobStorage'

const ZOOM_KEY = 'setZoomsToMatches'

/** What is known about finishing the set, while the user is asked. */
export interface SetQuestion {
  /** Asked because there is no next image, not because of the button. */
  atEnd: boolean
  opened: number
  total: number
  /** The first image that nobody opened. */
  notOpened: string | null
  /** The pictures that were opened in every job they are in, by their ID in the project, which is what a verdict is about. */
  good: string[]
}

export interface FinishedSet {
  marked: number
}

interface SetWorkOptions {
  setId: string | null
  storage: JobStorage
  view: CanvasView
  /** With `isGiven`, the page selects and not the person. */
  select: (ids: string[], isGiven?: boolean) => void
}

/** A set as a piece of work: where it is from, and for the image on screen its job and the shapes that it is in the set for. These are selected when the image comes, so that one key repairs them. */
export function useSetWork({ setId, storage: { set: { set, jobs, entries, gone, images }, currentImage, currentAnnotations, annotationStatus, saveNow, pendingEdits }, view, select }: SetWorkOptions) {
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const projectId = setId === null ? null : projectOfSet(setId)
  const { data: project, isError: hasNoProject } = useQuery({ ...projectQuery(projectId ?? 0), enabled: projectId !== null })

  const imageId = currentImage?.id ?? null
  const entry = imageId === null ? undefined : entries.get(imageId)
  // A shape that is deleted and brought back gets another ID on the server, but keeps the one it has here
  const [known] = useState(() => new Set<string>())
  const matches = !entry?.matches.length ? [] : currentAnnotations.filter(({ id, backendId }) => known.has(id) || (!!backendId && entry.matches.includes(backendId)))

  const [zooms, setZooms] = useState(() => localStorage.getItem(ZOOM_KEY) === 'true')
  const zoomTo = (shapes: readonly Annotation[]) => {
    if (shapes.length > 0) view.show(shapes.map(annotationBounds).reduce(union))
    // Matches all over the image fit only as a whole, and then the image belongs in the middle
    if (shapes.length === 0 || view.get().zoom <= 1) view.reset()
  }

  const [opened] = useState(() => new Set(set ? openedOf(set.id) : []))

  // Once for each visit to an image: what is let go or deleted afterwards stays so
  const arrivedAt = useRef<string | null>(null)
  useEffect(() => {
    if (!set || imageId === null || annotationStatus !== 'ready' || arrivedAt.current === imageId) return
    arrivedAt.current = imageId
    if (!opened.has(imageId)) keepOpened(set.id, opened.add(imageId))
    matches.forEach(({ id }) => known.add(id))
    if (matches.length > 0) select(matches.map(({ id }) => id), true)
    if (zooms) zoomTo(matches)
  })

  // The page before this one, if it was a page of the app
  const [cameFrom] = useState(() => router.state.resolvedLocation)
  const path = `/dashboard/projects/${projectId}`

  // Explore added images in its tab, or took them back. A page that nobody looks at can load again by itself, at the same image
  useEffect(() => {
    if (!set) return
    return subscribeToSets(() => {
      const now = setById(set.id)
      if (!now || now.changedAt === set.changedAt) return
      const say = () => { toast('This set was changed in Explore. Load this page again to see it.', { id: 'more-in-set' }) }
      if (document.hidden) void saveNow().then(() => { if (pendingEdits() === 0) window.location.reload(); else say() }, say)
      else say()
    })
  }, [set, saveNow, pendingEdits])

  // Its tab is told apart from the others by this
  const count = images.length
  useEffect(() => {
    if (!set || count === 0) return
    const before = document.title
    document.title = `Temporary set (${count.toLocaleString()}) · ${before}`
    return () => { document.title = before }
  }, [set, count])

  const [question, setQuestion] = useState<SetQuestion | null>(null)
  const askToFinish = (atEnd: boolean) => {
    const waiting = images.filter(({ id }) => !opened.has(id))
    const elsewhere = new Set(waiting.map(({ shared_image_id }) => shared_image_id))
    const good = new Set(images.flatMap(({ shared_image_id }) => (shared_image_id === null || elsewhere.has(shared_image_id) ? [] : [shared_image_id])))
    setQuestion({ atEnd, opened: images.length - waiting.length, total: images.length, notOpened: waiting[0]?.id ?? null, good: [...good] })
  }
  const finish = async (marksGood: boolean): Promise<FinishedSet | null> => {
    if (!set || !question) return null
    try {
      await saveNow()
      if (pendingEdits() > 0) throw new Error('Some changes are not saved yet.')
      if (marksGood) for (const ids of inRequests(question.good)) await projectImagesApi.review(set.projectId, 'good', ids)
      archiveSet(set.id)
    } catch (error) {
      toast.error(`The set is not finished. ${describeServiceError(error)}`)
      return null
    }
    outdateAnnotations(queryClient, [])
    tellOtherTabs()
    return { marked: marksGood ? question.good.length : 0 }
  }

  return {
    project: project ? { id: project.id, name: project.name } : hasNoProject ? null : undefined,
    readme: projectId !== null && project?.readme?.trim() ? project.id : null,
    name: set && nameOf(set),
    set, leftOut: set?.leftOut ?? null, gone,
    question, askToFinish, finish, closeQuestion: () => setQuestion(null),
    job: currentImage?.jobId === undefined ? undefined : jobs.get(currentImage.jobId),
    why: set && entry ? reasonOf(set, entry) : '',
    /** How many shapes of this image were in the set for a reason, and how many of them are still there. */
    asked: entry?.matches.length ?? 0, left: matches.length,
    /** Selects them again and brings them to the middle. As when the image came, an arrow key does not move them. */
    showMatches: () => {
      select(matches.map(({ id }) => id), true)
      zoomTo(matches)
    },
    zooms,
    setZooms: (value: boolean) => {
      setZooms(value)
      localStorage.setItem(ZOOM_KEY, String(value))
      zoomTo(value ? matches : [])
    },
    goBack: () => {
      if (projectId !== null && closeSetTab(projectId)) return
      const wasExplore = cameFrom?.pathname === path && (cameFrom.search as { tab?: string }).tab === 'explore'
      if (projectId === null) void navigate({ to: '/dashboard' })
      // Going back keeps the filters, and where the gallery was scrolled to
      else if (wasExplore) router.history.back()
      else void navigate({ to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'explore', ...set?.explore } })
    },
  }
}

export type SetWork = ReturnType<typeof useSetWork>

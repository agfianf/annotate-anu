import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { nameOf, projectOfSet, reasonOf } from '../lib/annotate-set'
import { projectQuery } from '../lib/queries'
import { annotationBounds, union } from '../components/canvas/geometry'
import type { CanvasView } from '../components/canvas/view'
import type { Annotation } from '../types/annotations'
import type { JobStorage } from './useJobStorage'

const ZOOM_KEY = 'setZoomsToMatches'

interface SetWorkOptions {
  setId: string | null
  storage: JobStorage
  view: CanvasView
  /** With `isGiven`, the page selects and not the person. */
  select: (ids: string[], isGiven?: boolean) => void
}

/** A set as a piece of work: where it is from, and for the image on screen its job and the shapes that it is in the set for. These are selected when the image comes, so that one key repairs them. */
export function useSetWork({ setId, storage: { set: { set, jobs, entries, gone }, currentImage, currentAnnotations, annotationStatus }, view, select }: SetWorkOptions) {
  const navigate = useNavigate()
  const router = useRouter()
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

  // Once for each visit to an image: what is let go or deleted afterwards stays so
  const arrivedAt = useRef<string | null>(null)
  useEffect(() => {
    if (!set || imageId === null || annotationStatus !== 'ready' || arrivedAt.current === imageId) return
    arrivedAt.current = imageId
    matches.forEach(({ id }) => known.add(id))
    if (matches.length > 0) select(matches.map(({ id }) => id), true)
    if (zooms) zoomTo(matches)
  })

  // The page before this one, if it was a page of the app
  const [cameFrom] = useState(() => router.state.resolvedLocation)
  const path = `/dashboard/projects/${projectId}`

  return {
    project: project ? { id: project.id, name: project.name } : hasNoProject ? null : undefined,
    readme: projectId !== null && project?.readme?.trim() ? project.id : null,
    name: set && nameOf(set),
    leftOut: set?.leftOut ?? null, gone,
    job: currentImage?.jobId === undefined ? undefined : jobs.get(currentImage.jobId),
    why: set && entry ? reasonOf(set, entry) : '',
    /** How many shapes of this image were in the set for a reason, and how many of them are still there. */
    asked: entry?.matches.length ?? 0, left: matches.length,
    /** Selects them again and brings them to the middle. */
    showMatches: () => {
      select(matches.map(({ id }) => id))
      zoomTo(matches)
    },
    zooms,
    setZooms: (value: boolean) => {
      setZooms(value)
      localStorage.setItem(ZOOM_KEY, String(value))
      zoomTo(value ? matches : [])
    },
    goBack: () => {
      const wasExplore = cameFrom?.pathname === path && (cameFrom.search as { tab?: string }).tab === 'explore'
      if (projectId === null) void navigate({ to: '/dashboard' })
      // Going back keeps the filters, and where the gallery was scrolled to
      else if (wasExplore) router.history.back()
      else void navigate({ to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'explore', ...set?.explore } })
    },
  }
}

export type SetWork = ReturnType<typeof useSetWork>

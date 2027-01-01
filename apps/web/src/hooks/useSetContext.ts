import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { keepInTab, setById, type SetEntry } from '../lib/annotate-set'
import { setsApi, type Label, type SetImage, type SetJob } from '../lib/api-client'
import { describeServiceError } from '../lib/api-error'
import { retried } from '../lib/retry'
import { setQuery } from '../lib/set-queries'

const NO_IMAGES: SetImage[] = []
const isSame = (before: readonly SetImage[], after: readonly SetImage[]) => before.length === after.length && before.every(({ id }, i) => id === after[i].id)

/** A set with its images and the jobs they are in. What Explore found is there at once. */
export function useSetContext(setId: string | null) {
  // As it was when the page opened. Another tab may make a new set of the project meanwhile, and the work here goes on
  const set = useMemo(() => (setId === null ? null : setById(setId)), [setId])
  useEffect(() => { if (set) keepInTab(set) }, [set])
  const { data, error, isError, refetch } = useQuery({ ...setQuery(setId ?? ''), enabled: setId !== null })

  // A new list would load every annotation again, so the one on screen stays as long as it has the same images
  const [images, setImages] = useState(NO_IMAGES)
  const now = data?.images ?? NO_IMAGES
  if (!isSame(images, now)) setImages(now)

  const jobs = useMemo(() => new Map<number, SetJob>((data?.jobs ?? []).map(job => [job.id, job])), [data?.jobs])
  const entries = useMemo(() => new Map<string, SetEntry>((set?.entries ?? []).map(entry => [entry.jobImageId, entry])), [set])
  const counts = useMemo(() => new Map((data?.images ?? []).map(({ id, annotation_count }) => [id, annotation_count ?? 0])), [data?.images])

  // Others can add labels while the page is open
  const [labels, setLabels] = useState<{ setId: string; labels: Label[] } | null>(null)
  const projectId = set?.projectId
  const someImage = images[0]?.id
  const refreshLabels = useCallback(async (): Promise<string[]> => {
    if (setId === null || projectId === undefined || someImage === undefined) return []
    const { labels } = await retried(() => setsApi.resolve(projectId, { job_image_ids: [someImage] }))
    setLabels({ setId, labels })
    return labels.map(({ id }) => id)
  }, [setId, projectId, someImage])

  return {
    set, jobs, entries, images, counts,
    labels: labels?.setId === setId ? labels.labels : data?.labels,
    allowedModelIds: data?.allowed_model_ids ?? null,
    /** Images that were in the set and are not in the project any more. */
    gone: set && data ? set.entries.length - data.images.length : 0,
    loading: setId !== null && !data && !isError,
    error: data || !error ? null : describeServiceError(error),
    refreshLabels,
    retry: useCallback(() => { void refetch() }, [refetch]),
  }
}

export type SetContext = ReturnType<typeof useSetContext>

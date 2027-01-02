import { useCallback, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { projectOfSet } from '../lib/annotate-set'
import { setsApi, type Label, type SetImage, type SetJob } from '../lib/api-client'
import { describeServiceError } from '../lib/api-error'
import { retried } from '../lib/retry'
import { setQuery, SetIsGone } from '../lib/set-queries'

const NO_IMAGES: SetImage[] = []
const isSame = (before: readonly SetImage[], after: readonly SetImage[]) => before.length === after.length && before.every(({ id }, i) => id === after[i].id)

/** A set with its images and the jobs they are in. `setId` is as in the address. */
export function useSetContext(setId: string | null) {
  const { data, error, isError, refetch } = useQuery({ ...setQuery(setId ?? ''), enabled: setId !== null })

  // A new list would load every annotation again, so the one on screen stays as long as it has the same images
  const [images, setImages] = useState(NO_IMAGES)
  const now = data?.images ?? NO_IMAGES
  if (!isSame(images, now)) setImages(now)

  const jobs = useMemo(() => new Map<number, SetJob>((data?.jobs ?? []).map(job => [job.id, job])), [data?.jobs])
  const entries = useMemo(() => new Map((data?.images ?? []).map(({ id, matches, why }) => [id, { matches, why }])), [data?.images])
  const counts = useMemo(() => new Map((data?.images ?? []).map(({ id, annotation_count }) => [id, annotation_count ?? 0])), [data?.images])

  // Others can add labels while the page is open
  const [labels, setLabels] = useState<{ setId: string; labels: Label[] } | null>(null)
  const projectId = setId === null ? null : projectOfSet(setId)
  const someImage = images[0]?.id
  const refreshLabels = useCallback(async (): Promise<string[]> => {
    if (setId === null || projectId === null || someImage === undefined) return []
    const { labels } = await retried(() => setsApi.resolve(projectId, { job_image_ids: [someImage] }))
    setLabels({ setId, labels })
    return labels.map(({ id }) => id)
  }, [setId, projectId, someImage])

  const refusal = (error as { response?: { status?: number } } | null)?.response?.status ?? 0
  return {
    /** Null until it is loaded. */
    set: data?.set ?? null,
    projectId, jobs, entries, images, counts,
    explore: data?.explore, leftOut: data?.left_out ?? null,
    /** Images that the signed-in person had on the screen, as it was when the page loaded. */
    opened: data?.opened,
    labels: labels?.setId === setId ? labels.labels : data?.labels,
    allowedModelIds: data?.allowed_model_ids ?? null,
    modelSettings: data?.model_settings,
    /** Images that were in the set and are not in the project any more. */
    gone: data?.skipped.gone ?? 0,
    loading: setId !== null && !data && !isError,
    error: data || !error ? null : describeServiceError(error),
    /** Asking again would not help. */
    isGone: !data && (error instanceof SetIsGone || (refusal >= 400 && refusal < 500)),
    refreshLabels,
    retry: useCallback(() => { void refetch() }, [refetch]),
  }
}

export type SetContext = ReturnType<typeof useSetContext>

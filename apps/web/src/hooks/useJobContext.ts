import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import { jobsApi, type ImageResponse, type JobDetail } from '../lib/api-client'
import { describeServiceError } from '../lib/api-error'
import { jobDetailQuery, jobImagesQuery } from '../lib/queries'
import { retried } from '../lib/retry'
import { startsWhenOpened } from '../lib/status'

const NO_IMAGES: ImageResponse[] = []
const NO_COUNTS: ReadonlyMap<string, number> = new Map()

interface OpenJob {
  jobId: string
  job: JobDetail
  images: ImageResponse[]
  /** How many annotations the server has for each image. */
  counts: ReadonlyMap<string, number>
}

const countsOf = (images: readonly ImageResponse[]) => new Map(images.map(({ id, annotation_count }) => [id, annotation_count ?? 0]))

/** What an earlier visit or a rest of the pointer on the link has left. */
function keptJob(client: QueryClient, jobId: string | null): OpenJob | null {
  const job = jobId && client.getQueryData(jobDetailQuery(jobId).queryKey)
  const images = jobId && client.getQueryData(jobImagesQuery(jobId).queryKey)
  return jobId && job && images ? { jobId, job, images, counts: countsOf(images) } : null
}

/** The images as they are on screen when they are still the same ones: a new list would load every annotation again. */
const settled = (before: ImageResponse[] | undefined, after: ImageResponse[]) =>
  before?.length === after.length && before.every(({ id }, index) => id === after[index].id) ? before : after

/**
 * A job with its images. What is known of it is shown at once, and replaced by what the server says now.
 * Opening a job nobody has started yet starts it, and so does opening your own that a reviewer returned.
 */
export function useJobContext(jobId: string | null) {
  const userId = useAuth().user?.id
  const client = useQueryClient()
  const kept = useMemo(() => keptJob(client, jobId), [client, jobId])
  const [loaded, setLoaded] = useState<OpenJob | null>(null)
  const [failed, setFailed] = useState<{ jobId: string; message: string } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!jobId) return
    let left = false
    const load = async () => {
      try {
        // The image list does not depend on the job's details, so both are asked for at once
        const [job, images] = await Promise.all([client.fetchQuery(jobDetailQuery(jobId)), client.fetchQuery(jobImagesQuery(jobId))])
        if (left) return
        setLoaded(now => ({ jobId, job, images: settled(now?.jobId === jobId ? now.images : kept?.images, images), counts: countsOf(images) }))
        if (!startsWhenOpened(job, userId)) return
        // Not part of loading: the images can be worked on even if this fails
        // The answer has the row of the job, without its labels and the name of who works on it
        const started = { ...job, ...await jobsApi.start(job.id), assignee: job.assignee }
        client.setQueryData(jobDetailQuery(jobId).queryKey, started)
        if (!left) setLoaded(now => now?.jobId === jobId ? { ...now, job: { ...started, labels: now.job.labels } } : now)
      } catch (error) {
        console.error('Failed to open or start the job:', error)
        if (!left) setFailed({ jobId, message: describeServiceError(error) })
      }
    }
    void load()
    return () => { left = true }
  }, [client, jobId, kept, attempt, userId])

  /** Ask the server for the project's labels again, as others can add some while this page is open. Returns their IDs. */
  const refreshLabels = useCallback(async (): Promise<string[]> => {
    if (!jobId) return []
    const { labels } = await retried(() => jobsApi.get(jobId))
    setLoaded(now => now?.jobId === jobId ? { ...now, job: { ...now.job, labels } } : now)
    return labels.map(({ id }) => id)
  }, [jobId])

  const failure = failed?.jobId === jobId ? failed : null
  // Once the server has sent the job, a failed start is no reason to hide it. What was only kept is not enough to work on: the job may be gone, and it was not started
  const current = loaded?.jobId === jobId ? loaded : failure ? null : kept
  const error = current ? null : failure?.message ?? null
  return {
    job: current?.job ?? null,
    images: current?.images ?? NO_IMAGES,
    counts: current?.counts ?? NO_COUNTS,
    loading: jobId !== null && !current && !error,
    error,
    refreshLabels,
    retry: useCallback(() => {
      setFailed(null)
      setAttempt(n => n + 1)
    }, []),
  }
}

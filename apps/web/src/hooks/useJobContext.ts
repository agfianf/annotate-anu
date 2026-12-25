import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { imagesApi, jobsApi, type ImageResponse, type JobDetail } from '../lib/api-client'
import { describeServiceError } from '../lib/api-error'
import { retried } from '../lib/retry'
import { startsWhenOpened } from '../lib/status'

const NO_IMAGES: ImageResponse[] = []

/** A job with its images. Opening a job nobody has started yet starts it, and so does opening your own that a reviewer returned. */
export function useJobContext(jobId: string | null) {
  const userId = useAuth().user?.id
  const [loaded, setLoaded] = useState<{ jobId: string; job: JobDetail; images: ImageResponse[] } | null>(null)
  const [failed, setFailed] = useState<{ jobId: string; message: string } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!jobId) return
    let left = false
    const load = async () => {
      try {
        // The image list does not depend on the job's details, so both are asked for at once
        const [job, { images }] = await Promise.all([retried(() => jobsApi.get(jobId)), retried(() => imagesApi.listAllForJob(jobId))])
        if (left) return
        setLoaded({ jobId, job, images })
        if (!startsWhenOpened(job, userId)) return
        // Not part of loading: the images can be worked on even if this fails
        await jobsApi.start(job.id)
        const started = await jobsApi.get(jobId)
        if (!left) setLoaded({ jobId, job: started, images })
      } catch (error) {
        console.error('Failed to open or start the job:', error)
        if (!left) setFailed({ jobId, message: describeServiceError(error) })
      }
    }
    void load()
    return () => { left = true }
  }, [jobId, attempt, userId])

  /** Ask the server for the project's labels again, as others can add some while this page is open. Returns their IDs. */
  const refreshLabels = useCallback(async (): Promise<string[]> => {
    if (!jobId) return []
    const { labels } = await retried(() => jobsApi.get(jobId))
    setLoaded(now => now?.jobId === jobId ? { ...now, job: { ...now.job, labels } } : now)
    return labels.map(({ id }) => id)
  }, [jobId])

  const current = loaded?.jobId === jobId ? loaded : null
  // Once the job is there, a failed start is no reason to hide it
  const error = !current && failed?.jobId === jobId ? failed.message : null
  return {
    job: current?.job ?? null,
    images: current?.images ?? NO_IMAGES,
    loading: jobId !== null && !current && !error,
    error,
    refreshLabels,
    retry: useCallback(() => {
      setFailed(null)
      setAttempt(n => n + 1)
    }, []),
  }
}

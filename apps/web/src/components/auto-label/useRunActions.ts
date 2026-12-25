import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { autoLabelApi, runDetailsQuery, runsKey, type AutoLabelRun } from '@/lib/auto-label-client'
import { plural } from '@/lib/format'

/** What can be done with a run. One thing at a time for each, which is in `busyId` meanwhile. */
export function useRunActions(projectId: number) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [busyId, setBusyId] = useState<string | null>(null)

  const actions = useMemo(() => {
    const act = async (run: AutoLabelRun, work: () => Promise<string | void>, failed: string) => {
      setBusyId(run.id)
      try {
        const done = await work()
        if (done) toast.success(done)
      } catch (error) {
        toast.error(getApiErrorMessage(error, failed))
      } finally {
        await queryClient.invalidateQueries({ queryKey: runsKey(projectId) })
        setBusyId(null)
      }
    }
    return {
      stop: (run: AutoLabelRun) =>
        act(run, async () => {
          await autoLabelApi.stop(projectId, run.id)
          return run.status === 'waiting' ? 'Cancelled' : 'Stopped. What it found so far stays.'
        }, 'The run could not be stopped'),
      goOn: (run: AutoLabelRun, retryFailed = false) => act(run, () => autoLabelApi.goOn(projectId, run.id, retryFailed).then(() => 'It goes on'), 'The run could not go on'),
      removeOpen: (run: AutoLabelRun) =>
        act(run, async () => {
          const removed = await autoLabelApi.removeOpen(projectId, run.id)
          // Explore and the images show them too
          void queryClient.invalidateQueries({ queryKey: ['project-explore-infinite'] })
          return removed === 0 ? 'There were none left' : `Removed ${plural(removed, 'suggestion')}`
        }, 'The suggestions could not be removed'),
      /** Opens the image with the first open suggestion of the job that has the most. */
      review: (run: AutoLabelRun) =>
        act(run, async () => {
          const { jobs } = await queryClient.fetchQuery(runDetailsQuery(projectId, run.id))
          if (!jobs[0]) return 'Everything was decided already'
          await navigate({ to: '/annotation', search: { jobId: String(jobs[0].job_id), imageId: jobs[0].image_id } })
        }, 'The job could not be opened'),
    }
  }, [projectId, queryClient, navigate])

  return { ...actions, busyId }
}

export type RunActions = ReturnType<typeof useRunActions>

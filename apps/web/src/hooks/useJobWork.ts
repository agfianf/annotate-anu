import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import toast from 'react-hot-toast'
import { useAuth } from '../contexts/AuthContext'
import { jobsApi, suggestionsApi, type JobDetail } from '../lib/api-client'
import { describeServiceError } from '../lib/api-error'
import { invalidateWork, patchCachedJob, projectQuery, taskQuery } from '../lib/queries'
import { hasProjectRole } from '../lib/roles'
import { isReturned } from '../lib/status'
import { SAVE_NOTICE } from './useAutoSave'
import { useJobChange } from './useJobChange'
import { useProjectRoles } from './useProjectRoles'

/** What is known about finishing the job, while the user is asked. */
export interface FinishQuestion {
  /** Asked because there is no next image, not because of the button. */
  atEnd: boolean
  unfinished: number
  total: number
  /** What models suggested and nobody decided on. `images` has the number for each image, by its ID in the job. */
  suggestions: { open: number; images: Record<string, number> } | null
}

const REVIEWS = '/dashboard/qc'

/**
 * The job as a piece of work: where it belongs, what the reviewer said, handing it in, and deciding about it.
 * @param reviewId - the quality review that the page was opened from
 */
export function useJobWork(job: JobDetail | null, saveNow: () => Promise<void>, reviewId?: string) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const router = useRouter()
  const taskId = String(job?.task_id ?? '')
  const projectId = job?.project_id ?? null
  const { data: task } = useQuery({ ...taskQuery(taskId), enabled: job !== null })
  const { data: project, isError: hasNoProject } = useQuery({ ...projectQuery(projectId ?? 0), enabled: projectId !== null })
  const role = useProjectRoles(projectId === null ? [] : [projectId]).get(projectId ?? 0)
  // As in the job list: who does the work hands it in, or who runs the project
  const isMaintainer = hasProjectRole(role, 'maintainer')
  const canFinish = job?.status === 'in_progress' && hasProjectRole(role, 'annotator') && (isMaintainer || job.assignee_id === user?.id)
  const isApproved = job?.status === 'approved'
  const isFinished = job?.status === 'completed' || job?.status === 'review'
  const review = useJobChange(taskId, String(projectId ?? ''))

  const [isBusy, setIsBusy] = useState(false)
  const [question, setQuestion] = useState<FinishQuestion | null>(null)
  const [isReturning, setIsReturning] = useState(false)
  // The page before this one, if it was a page of the app
  const [cameFrom] = useState(() => router.state.resolvedLocation?.pathname)

  const goBack = () => {
    if (reviewId !== undefined) {
      if (cameFrom === REVIEWS) router.history.back()
      else void navigate({ to: REVIEWS, search: { sessionId: reviewId } })
      return
    }
    const path = `/dashboard/projects/${projectId}/tasks/${taskId}`
    if (projectId === null) void navigate({ to: '/dashboard' })
    // Going back keeps the filters of the list
    else if (cameFrom === path) router.history.back()
    else void navigate({ to: '/dashboard/projects/$projectId/tasks/$taskId', params: { projectId: String(projectId), taskId } })
  }

  const finish = async () => {
    if (!job) return
    try {
      const { status, rejection_reason } = await jobsApi.complete(job.id)
      patchCachedJob(queryClient, taskId, job.id, { status, rejection_reason })
      invalidateWork(queryClient, projectId === null ? undefined : String(projectId))
      toast.success(`Job #${job.id} is done and waits for review`)
      goBack()
    } catch (error) {
      toast.error(`The job could not be marked as done. ${describeServiceError(error)}`)
    }
  }

  /** Saves, then finishes the job, or asks first when images are empty, suggestions are open or the user did not ask for it. */
  const handIn = async (atEnd: boolean) => {
    if (!job || !canFinish || isBusy) return
    setIsBusy(true)
    try {
      await saveNow()
      const [{ total_images: total, annotated_images: annotated }, { open, images }] = await Promise.all([jobsApi.get(job.id), suggestionsApi.summary(job.id)])
      if (atEnd || annotated < total || open > 0) setQuestion({ atEnd, unfinished: total - annotated, total, suggestions: open > 0 ? { open, images } : null })
      else await finish()
    } catch (error) {
      toast.error(`The job cannot be marked as done yet. ${describeServiceError(error)}`, { id: SAVE_NOTICE })
    } finally {
      setIsBusy(false)
    }
  }

  /** A decision covers what is on the screen, so that is stored first. */
  const decide = async (decision: (job: JobDetail) => Promise<boolean>): Promise<boolean> => {
    if (!job || isBusy) return false
    setIsBusy(true)
    try {
      await saveNow()
      if (!await decision(job)) return false
      goBack()
      return true
    } catch (error) {
      toast.error(`Your changes have to be saved first. ${describeServiceError(error)}`, { id: SAVE_NOTICE })
      return false
    } finally {
      setIsBusy(false)
    }
  }

  return {
    status: job?.status,
    taskId,
    taskName: task?.name,
    /** Undefined until it is loaded, and null when it could not be. */
    project: project ? { id: project.id, name: project.name } : hasNoProject ? null : undefined,
    readme: projectId !== null && project?.readme?.trim() ? projectId : null,
    returnedBecause: job && isReturned(job) ? job.rejection_reason : null,
    goBack, isFromReview: reviewId !== undefined,
    isApproved,
    /** Undefined while the role is loading. */
    mayCorrect: role && isMaintainer,
    /** What was accepted must not change unseen: only those who may accept it can edit it. The server refuses the others. */
    isReadOnly: isApproved && !isMaintainer,
    accept: isFinished && isMaintainer ? () => void decide(review.accept) : undefined,
    askToReturn: (isFinished || isApproved) && isMaintainer ? () => setIsReturning(true) : undefined,
    /** The job to return, while the reason is asked for. */
    returning: isReturning ? job : null,
    stopReturning: () => setIsReturning(false),
    returnJob: (_: unknown, reason: string) => decide(job => review.returnJob(job, reason)),
    canFinish, isBusy, handIn, finish,
    question, closeQuestion: () => setQuestion(null),
  }
}

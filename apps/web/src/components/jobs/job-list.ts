/** Which jobs of a task the page shows, and in what order. */

import type { Job } from '../../lib/api-client'
import { nextStep, openJobs } from '../../lib/my-work.ts'
import { isFinished, JOB_STATUSES } from '../../lib/status.ts'
import { NOBODY, personName } from '../tasks/task-list.ts'

export const JOB_ORDERS = [
  { value: 'first', name: 'First job first' },
  { value: 'last', name: 'Last job first' },
  { value: 'changed', name: 'Last changed first' },
  { value: 'status', name: 'Status, first steps first' },
  { value: 'least', name: 'Least done first' },
] as const

export type JobOrder = (typeof JOB_ORDERS)[number]['value']

/** Finished work that waits for somebody to accept or return it. */
export const isToReview = (job: Pick<Job, 'status'>): boolean => ['completed', 'review'].includes(job.status)

/** What this user does with a job, as the word on the way into it. */
export function stepOf(job: Job, userId: string | undefined, canManage: boolean): 'Fix' | 'Continue' | 'Start' | 'Review' | 'Open' {
  if (canManage && isToReview(job)) return 'Review'
  return !!userId && job.assignee_id === userId && openJobs([job]).length > 0 ? nextStep(job) : 'Open'
}

/** The number of the job, or the name of the person who has it. */
export function findJobs(jobs: Job[], text: string): Job[] {
  const query = text.trim().toLowerCase()
  if (!query) return jobs
  return jobs.filter((job) => `job #${job.id} ${personName(job.assignee)}`.toLowerCase().includes(query))
}

/** `assignee` is a user id, or `NOBODY`. */
export const ofAssignee = (jobs: Job[], assignee: string | undefined): Job[] =>
  assignee ? jobs.filter((job) => (assignee === NOBODY ? !job.assignee_id : job.assignee_id === assignee)) : jobs

/** Finished work has no images left, even when some of them had nothing to mark. */
const share = (job: Job) => (isFinished(job.status) ? 1 : job.annotated_images / Math.max(job.total_images, 1))

export function sortJobs(jobs: Job[], order: JobOrder): Job[] {
  return [...jobs].sort((a, b) => {
    const byNumber = Number(a.id) - Number(b.id)
    if (order === 'last') return -byNumber
    if (order === 'changed') return Date.parse(b.updated_at) - Date.parse(a.updated_at) || byNumber
    if (order === 'status') return JOB_STATUSES.indexOf(a.status) - JOB_STATUSES.indexOf(b.status) || byNumber
    if (order === 'least') return share(a) - share(b) || byNumber
    return byNumber
  })
}

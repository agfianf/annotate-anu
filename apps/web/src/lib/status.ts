import type { Job } from './api-client';

/** Colours of every work status, for tasks and jobs alike. All pairs pass WCAG AA. */
const STATUS: Record<string, { label: string; dot: string }> = {
  pending: { label: 'Pending', dot: 'bg-gray-400' },
  assigned: { label: 'Assigned', dot: 'bg-purple-500' },
  in_progress: { label: 'In progress', dot: 'bg-amber-500' },
  review: { label: 'In review', dot: 'bg-sky-500' },
  curate: { label: 'In curation', dot: 'bg-sky-500' },
  completed: { label: 'Completed', dot: 'bg-brand-500' },
  approved: { label: 'Approved', dot: 'bg-success-600' },
  rejected: { label: 'Returned', dot: 'bg-red-600' },
};

export const JOB_STATUSES = Object.keys(STATUS);

export function statusLabel(status: string): string {
  return STATUS[status]?.label ?? status.replace(/_/g, ' ');
}

/** The colour of a status as a small dot next to its name. */
export function statusDot(status: string): string {
  return STATUS[status]?.dot ?? 'bg-gray-400';
}

/** Nothing left to annotate. Images without annotations had nothing to mark. */
export const isFinished = (status: string): boolean => ['completed', 'review', 'approved'].includes(status);

/** Whether opening a job begins the work on it. Returned work is taken up only by who has to do it: a reviewer opens it too, to look. */
export const startsWhenOpened = (job: Pick<Job, 'status' | 'assignee_id'>, userId: string | undefined): boolean =>
  ['pending', 'assigned'].includes(job.status) || (job.status === 'rejected' && !!userId && job.assignee_id === userId);

/** Work that a reviewer sent back carries the reason until it is finished again. */
export const isReturned = (job: Pick<Job, 'status' | 'rejection_reason'>): boolean =>
  !!job.rejection_reason && ['pending', 'assigned', 'in_progress', 'rejected'].includes(job.status);

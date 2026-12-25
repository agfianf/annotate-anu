import type { Job } from './api-client';

/** Colours of every work status, for tasks and jobs alike. All pairs pass WCAG AA. */
const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'Pending', tone: 'bg-gray-100 text-gray-700' },
  assigned: { label: 'Assigned', tone: 'bg-purple-100 text-purple-800' },
  in_progress: { label: 'In progress', tone: 'bg-amber-100 text-amber-900' },
  review: { label: 'In review', tone: 'bg-sky-100 text-sky-900' },
  curate: { label: 'In curation', tone: 'bg-sky-100 text-sky-900' },
  completed: { label: 'Completed', tone: 'bg-blue-100 text-blue-800' },
  approved: { label: 'Approved', tone: 'bg-success-100 text-success-800' },
  rejected: { label: 'Returned', tone: 'bg-red-100 text-red-800' },
};

export const JOB_STATUSES = Object.keys(STATUS);

export function statusLabel(status: string): string {
  return STATUS[status]?.label ?? status.replace(/_/g, ' ');
}

export function statusTone(status: string): string {
  return STATUS[status]?.tone ?? 'bg-gray-100 text-gray-700';
}

/** Nothing left to annotate. Images without annotations had nothing to mark. */
export const isFinished = (status: string): boolean => ['completed', 'review', 'approved'].includes(status);

/** Whether opening a job begins the work on it. Returned work is taken up only by who has to do it: a reviewer opens it too, to look. */
export const startsWhenOpened = (job: Pick<Job, 'status' | 'assignee_id'>, userId: string | undefined): boolean =>
  ['pending', 'assigned'].includes(job.status) || (job.status === 'rejected' && !!userId && job.assignee_id === userId);

/** Work that a reviewer sent back carries the reason until it is finished again. */
export const isReturned = (job: Pick<Job, 'status' | 'rejection_reason'>): boolean =>
  !!job.rejection_reason && ['pending', 'assigned', 'in_progress', 'rejected'].includes(job.status);

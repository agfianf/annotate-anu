/** What the panels of Home share besides their parts: where they lead and what their marks look like. */

import type { WaitingKind, WorkItem } from '@/lib/my-work';
import type { QCSession } from '@/lib/qc-client';
import { countOf } from '@/lib/review-list';
import { statusDot } from '@/lib/status';
import { cn } from '@/lib/utils';

/** Where a job is reviewed: the jobs of its task that wait for the same thing. */
export const reviewPlace = ({ job, task, project }: WorkItem) =>
  ({
    to: '/dashboard/projects/$projectId/tasks/$taskId',
    params: { projectId: String(project.id), taskId: String(task.id) },
    search: { status: job.status },
  }) as const;

export const workPlace = ({ job }: WorkItem) => ({ to: '/annotation', search: { jobId: String(job.id) } }) as const;

/** The review with the most annotations that people did not agree on. */
export const mostDisputed = (reviews: QCSession[]): QCSession | undefined =>
  reviews.reduce<QCSession | undefined>((most, review) => (countOf(review.stats, 'disputed') > countOf(most?.stats, 'disputed') ? review : most), undefined);

/** The colour of a job by why it waits. A job to review is hollow, so that nobody needs the colours to tell them apart. */
export const WAITING: Record<WaitingKind, { label: string; mark: string }> = {
  todo: { label: 'To do', mark: 'bg-primary' },
  returned: { label: 'Returned', mark: cn(statusDot('rejected'), 'dark:bg-[#f0605c]') },
  review: { label: 'To review', mark: 'border-2 border-brand-600 bg-white' },
};

/** The panel of progress shows this many projects. */
export const PROJECT_ROWS = 6;

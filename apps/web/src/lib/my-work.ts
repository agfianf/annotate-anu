/** The jobs that wait for one person, for the home page and the lists of one task. */

import type { Job } from './api-client';
import { isReturned } from './status.ts';

export interface WorkItem {
  job: Job;
  task: { id: number; name: string };
  project: { id: number; name: string };
}

export interface MyWork {
  /** Jobs assigned to the user that still need work, most urgent first. */
  next: WorkItem[];
  /** Finished jobs in the user's own projects that wait for a decision. */
  to_review: WorkItem[];
  /** Whether there are more of either than were sent. */
  has_more_next: boolean;
  has_more_to_review: boolean;
}

/** Returned work first, then what was begun, then what was handed out. */
const urgency = (job: Job): number =>
  isReturned(job) ? 0 : job.status === 'in_progress' ? 1 : job.status === 'assigned' ? 2 : 3;

/** Of the jobs that were begun, the one worked on last comes first. */
const byUrgency = (a: Job, b: Job): number =>
  urgency(a) - urgency(b) || (urgency(a) === 1 ? b.updated_at.localeCompare(a.updated_at) : 0);

const isOpen = (job: Job) => ['pending', 'assigned', 'in_progress', 'rejected'].includes(job.status);

/** Those that still need work, most urgent first. */
export const openJobs = (jobs: readonly Job[]): Job[] => jobs.filter(isOpen).sort(byUrgency);

/** What the user does with an open job of their own. */
export const nextStep = (job: Pick<Job, 'status' | 'rejection_reason'>): 'Fix' | 'Continue' | 'Start' =>
  isReturned(job) ? 'Fix' : job.status === 'in_progress' ? 'Continue' : 'Start';

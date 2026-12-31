/** The jobs that wait for one person, for the home page and the lists of one task. */

import type { Job } from './api-client';
import { plural } from './format.ts';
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

/** The number stays, because everybody finds a job by it. */
export const jobName = ({ id, name }: Pick<Job, 'id' | 'name'>): string => (name ? `${name}, job ${id}` : `Job ${id}`);

/** Waiting longer than this many days is worth pointing out. */
export const WEEK = 7;
/** The last column of the chart holds everything from this day on. */
export const LAST_DAY = 14;

const dayNumber = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

/** Days of the calendar since the job last changed, so that a job of last night has waited one day. A clock that runs behind the server's counts as today. */
export const daysWaited = ({ updated_at }: Pick<Job, 'updated_at'>, now: Date): number => Math.max(0, dayNumber(now) - dayNumber(new Date(updated_at)));

export const waitedText = (days: number): string => (days === 0 ? 'waiting since today' : `waiting ${plural(days, 'day')}`);

export type WaitingKind = 'returned' | 'todo' | 'review';

export interface WaitingJob {
  item: WorkItem;
  kind: WaitingKind;
  days: number;
}

/** Every job that waits for the user: returned work, then the rest to do, then what is to review. */
export function waitingJobs({ next, to_review }: MyWork, now: Date): WaitingJob[] {
  const waiting = (item: WorkItem, kind: WaitingKind): WaitingJob => ({ item, kind, days: daysWaited(item.job, now) });
  const [returned, others] = [next.filter(({ job }) => isReturned(job)), next.filter(({ job }) => !isReturned(job))];
  return [...returned.map((item) => waiting(item, 'returned')), ...others.map((item) => waiting(item, 'todo')), ...to_review.map((item) => waiting(item, 'review'))];
}

/** The same jobs in one list for each day, from today to `LAST_DAY` and longer. */
export function byDay(jobs: readonly WaitingJob[]): WaitingJob[][] {
  const days: WaitingJob[][] = Array.from({ length: LAST_DAY + 1 }, () => []);
  for (const job of jobs) days[Math.min(job.days, LAST_DAY)].push(job);
  return days;
}

/** What the chart of waiting jobs says. `hasMore` when the server has more jobs than it sent. */
export function waitingFinding(days: readonly number[], hasMore: boolean): string {
  const total = days.length;
  const late = days.filter((day) => day > WEEK).length;
  const count = late.toLocaleString();
  const have = late === 1 ? 'has' : 'have';
  if (total === 0) return 'No job waits for you';
  // Those that were not sent can have waited too
  if (hasMore) return late === 0 ? `None of the ${total.toLocaleString()} jobs shown has waited more than a week` : `At least ${count} of your ${total.toLocaleString()}+ jobs ${have} waited more than a week`;
  if (total === 1) return days[0] === 0 ? 'Your only job is from today' : `Your only job has waited ${days[0]} ${days[0] === 1 ? 'day' : 'days'}`;
  if (late === 0) return 'None of your jobs has waited more than a week';
  if (late === total) return `${total === 2 ? 'Both' : `All ${count}`} of your jobs have waited more than a week`;
  return `${count} of your ${total.toLocaleString()} jobs ${have} waited more than a week`;
}

const byAge = (a: WorkItem, b: WorkItem) => Date.parse(a.job.updated_at) - Date.parse(b.job.updated_at);

/** Returned work first, and then what has waited longest. */
export const longestFirst = (items: readonly WorkItem[]): WorkItem[] => [...items].sort((a, b) => Number(isReturned(b.job)) - Number(isReturned(a.job)) || byAge(a, b));

export const oldestOf = (jobs: readonly WaitingJob[]): WaitingJob | undefined => [...jobs].sort((a, b) => byAge(a.item, b.item))[0];

/** Every word has to be in the project, the task or the job. */
export function findJobs(items: readonly WorkItem[], text: string): WorkItem[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(({ job, task, project }) => {
    const names = `${project.name} ${task.name} ${jobName(job)} #${job.id} ${job.assignee?.full_name ?? ''} ${job.assignee?.username ?? ''}`.toLowerCase();
    return words.every((word) => names.includes(word));
  });
}

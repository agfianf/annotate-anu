/** What the page around the panels takes from the list of jobs: the one that matters most to somebody, and the one that somebody worked on last. */

import type { ProjectDetail } from '@/lib/api-client';
import type { OverviewJob, OverviewTask, VersionsNow } from '@/lib/overview-client';
// The unit tests run these without the aliases of Vite
import { plural } from '../../lib/format.ts';
import { isReturned } from '../../lib/status.ts';

export interface FoundJob extends OverviewJob {
  task: string;
}

export const jobsOf = (tasks: readonly OverviewTask[]): FoundJob[] => tasks.flatMap((task) => task.jobs.map((job) => ({ ...job, task: task.name })));

/** By its id, the number that the lists of jobs and the annotation page call it by too. */
export const jobName = ({ id, task }: Pick<FoundJob, 'id' | 'task'>) => `Job ${id}, ${task}`;

/** Latest first: what somebody saved annotations in, then what was annotated before anybody kept the time, then the rest. */
export function latestFirst(jobs: readonly FoundJob[]): FoundJob[] {
  const rank = (job: FoundJob) => (job.worked_at ? 2 : job.annotated_images > 0 ? 1 : 0);
  const at = (job: FoundJob) => Date.parse(job.worked_at ?? job.updated_at);
  return [...jobs].sort((a, b) => rank(b) - rank(a) || at(b) - at(a));
}

export const firstName = ({ full_name, username }: { full_name: string | null; username: string }): string => full_name?.trim().split(/\s+/)[0] || username;

export interface Greeting {
  text: string;
  /** The one step that matters most. */
  next?: { label: string; jobId: number };
}

const isToReview = ({ status }: OverviewJob) => status === 'completed' || status === 'review';
const waitsSince = (job: OverviewJob) => Date.parse(job.completed_at ?? job.updated_at);

/** What somebody who annotates does next: fix, go on, begin. */
function ownWork(jobs: readonly FoundJob[], userId: string | undefined): Greeting | undefined {
  const mine = latestFirst(jobs.filter(({ assignee }) => !!userId && assignee?.id === userId));
  const returned = mine.find(isReturned);
  if (returned) return { text: `Job ${returned.id} came back to you${returned.rejection_reason ? `: “${returned.rejection_reason}”` : '.'}`, next: { label: `Fix job ${returned.id}`, jobId: returned.id } };
  const begun = mine.find(({ status }) => status === 'in_progress');
  if (begun) {
    const left = begun.total_images - begun.annotated_images;
    return {
      text: left > 0 ? `${jobName(begun)}, has ${plural(left, 'image')} left.` : `Every image of job ${begun.id} is annotated. It only has to be sent.`,
      next: { label: `Continue job ${begun.id}`, jobId: begun.id },
    };
  }
  const given = mine.find(({ status }) => status === 'assigned' || status === 'pending');
  return given && { text: `${jobName(given)}, is yours: ${plural(given.total_images, 'image')}.`, next: { label: `Start job ${given.id}`, jobId: given.id } };
}

export function greetMaintainer(jobs: readonly FoundJob[], userId: string | undefined): Greeting {
  const waiting = jobs.filter(isToReview).sort((a, b) => waitsSince(a) - waitsSince(b));
  const [first] = waiting;
  if (first) return { text: waiting.length === 1 ? `${jobName(first)}, waits for your review.` : `${waiting.length.toLocaleString()} jobs wait for your review.`, next: { label: `Review job ${first.id}`, jobId: first.id } };
  const own = ownWork(jobs, userId);
  if (own) return own;
  if (jobs.length === 0) return { text: 'There are no jobs yet. They come with the first task.' };
  return { text: jobs.every(({ status }) => status === 'approved') ? 'Every job is approved. Well done!' : 'Nothing waits for your review. Enjoy the quiet.' };
}

export const greetAnnotator = (jobs: readonly FoundJob[], userId: string | undefined): Greeting =>
  ownWork(jobs, userId) ?? { text: 'No job waits for you right now. A maintainer can give you one.' };

export function greetViewer({ newest, since }: VersionsNow): Greeting {
  const fresh = since.new + since.changed;
  if (newest === null) return { text: fresh > 0 ? `There is no version yet, and ${plural(fresh, 'approved image')} could go into the first one.` : 'There is no version yet. It begins with the first approved images.' };
  if (fresh > 0) return { text: `The newest version is ${newest}, and ${plural(fresh, 'image is', 'images are')} ready for the next one.` };
  return { text: `The newest version is ${newest}, and it has everything that is approved.` };
}

/** Whether the greeting of this role is about versions. All others are about jobs. */
export const isGreetedByVersion = (role: ProjectDetail['user_role']) => role === 'viewer';

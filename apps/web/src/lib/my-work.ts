/**
 * The jobs that wait for one person, for the home page.
 *
 * The API has no call for this, so it is put together from the project, task and job lists. The scan is bounded: the newest projects, further back only while nothing to do was found, and the job lists of the tasks that can hold work.
 * Replace `loadMyWork` with a single request once the API offers one.
 */

import type { Job, Project, Task } from './api-client';
import { isReturned } from './status.ts';

const PROJECTS_AT_ONCE = 20;
const MAX_PROJECTS = 100;
/** Per round of projects: tasks that may hold a job of the user, and others that may hold one to review. */
const MAX_TASKS = 24;
const MAX_REVIEW_TASKS = 12;
const PARALLEL = 6;
/** With this many jobs to review, no more tasks are read for that alone. */
const ENOUGH = 4;

export interface WorkItem {
  job: Job;
  task: Task;
  project: Project;
}

export interface MyWork {
  /** Jobs assigned to the user that still need work, most urgent first. */
  next: WorkItem[];
  /** Finished jobs in the user's own projects that wait for a decision. */
  toReview: WorkItem[];
  /** Whether tasks or projects that were not read may hold more of either. */
  mayHaveMore: { next: boolean; toReview: boolean };
  openTasks: number;
  annotatedImages: number;
  totalImages: number;
  /** How many projects were looked through, newest first. */
  scannedProjects: number;
}

/** Where the lists come from. A list that fails should answer with an empty one: one project must not hide the work in the others. */
export interface WorkReader {
  tasks: (projectId: number) => Promise<Task[]>;
  jobs: (taskId: number) => Promise<Job[]>;
}

type Candidate = Pick<WorkItem, 'project' | 'task'>;

async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += PARALLEL) {
    results.push(...(await Promise.all(items.slice(start, start + PARALLEL).map(run))));
  }
  return results;
}

/** Returned work first, then what was begun, then what was handed out. */
const urgency = (job: Job): number =>
  isReturned(job) ? 0 : job.status === 'in_progress' ? 1 : job.status === 'assigned' ? 2 : 3;

/** Of the jobs that were begun, the one worked on last comes first. */
const byUrgency = (a: Job, b: Job): number =>
  urgency(a) - urgency(b) || (urgency(a) === 1 ? b.updated_at.localeCompare(a.updated_at) : 0);

const isOpen = (job: Job) => ['pending', 'assigned', 'in_progress', 'rejected'].includes(job.status);
const isToReview = (status: string) => ['completed', 'review'].includes(status);

/** Those that still need work, most urgent first. */
export const openJobs = (jobs: readonly Job[]): Job[] => jobs.filter(isOpen).sort(byUrgency);

/** What the user does with an open job of their own. */
export const nextStep = (job: Pick<Job, 'status' | 'rejection_reason'>): 'Fix' | 'Continue' | 'Start' =>
  isReturned(job) ? 'Fix' : job.status === 'in_progress' ? 'Continue' : 'Start';

export async function loadMyWork(read: WorkReader, userId: string, projects: Project[]): Promise<MyWork> {
  const next: WorkItem[] = [];
  const toReview: WorkItem[] = [];
  const mayHaveMore = { next: false, toReview: false };
  const work: MyWork = { next, toReview, mayHaveMore, openTasks: 0, annotatedImages: 0, totalImages: 0, scannedProjects: 0 };
  const limit = Math.min(projects.length, MAX_PROJECTS);

  /** Without the list of people it is unknown, so the task has to be read. */
  const mayBeMine = (task: Task) =>
    task.assignee_id === userId || !task.job_assignees || task.job_assignees.some(({ id }) => id === userId);
  const isOwned = (project: Project) => project.owner_id === userId;

  /** Reads the jobs of these tasks until there is enough, and answers with the tasks it left out. */
  async function collectJobs(candidates: Candidate[], most: number, isEnough: () => boolean): Promise<Candidate[]> {
    const last = Math.min(candidates.length, most);
    let looked = 0;
    while (looked < last && !isEnough()) {
      const batch = candidates.slice(looked, Math.min(looked + PARALLEL, last));
      looked += batch.length;
      const lists = await Promise.all(batch.map(({ task }) => read.jobs(task.id)));
      lists.forEach((jobs, index) => {
        const { project, task } = batch[index];
        for (const job of jobs) {
          if (job.assignee_id === userId && isOpen(job)) next.push({ job, task, project });
          if (isOwned(project) && isToReview(job.status)) toReview.push({ job, task, project });
        }
      });
    }
    return candidates.slice(looked);
  }

  while (work.scannedProjects < limit && next.length + toReview.length === 0) {
    const round = projects.slice(work.scannedProjects, work.scannedProjects + PROJECTS_AT_ONCE);
    work.scannedProjects += round.length;
    const taskLists = await inBatches(round, async (project) => ({ project, tasks: await read.tasks(project.id) }));
    const tasks = taskLists.flatMap(({ project, tasks }) => tasks.map((task) => ({ project, task })));
    const open = tasks.filter(({ task }) => task.status !== 'approved');
    work.openTasks += open.length;
    work.annotatedImages += tasks.reduce((sum, { task }) => sum + task.annotated_images, 0);
    work.totalImages += tasks.reduce((sum, { task }) => sum + task.total_images, 0);

    const withImages = open.filter(({ task }) => task.total_images > 0);
    // Those that are finished last: only so many tasks are read, and an open job is what matters most.
    const mine = withImages.filter(({ task }) => mayBeMine(task)).sort((a, b) => Number(isToReview(a.task.status)) - Number(isToReview(b.task.status)));
    // A finished task holds nothing but finished jobs, so those are read first.
    const others = withImages
      .filter(({ project, task }) => isOwned(project) && !mayBeMine(task))
      .sort((a, b) => Number(isToReview(b.task.status)) - Number(isToReview(a.task.status)));
    // All of the user's own, so that returned work is not missed.
    const unreadMine = await collectJobs(mine, MAX_TASKS, () => false);
    const unreadOthers = await collectJobs(others, MAX_REVIEW_TASKS, () => toReview.length >= ENOUGH);
    mayHaveMore.next ||= unreadMine.length > 0;
    mayHaveMore.toReview ||= [...unreadMine, ...unreadOthers].some(({ project }) => isOwned(project));
  }
  const unseen = projects.slice(work.scannedProjects);
  mayHaveMore.next ||= unseen.length > 0;
  mayHaveMore.toReview ||= unseen.some(isOwned);
  next.sort((a, b) => byUrgency(a.job, b.job));
  return work;
}

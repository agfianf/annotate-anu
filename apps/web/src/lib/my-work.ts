/**
 * The jobs that wait for one person, for the overview page.
 *
 * The API has no call for this, so it is put together from the project, task and job lists. The
 * scan is bounded: the newest projects, further back only while nothing to do was found, and the job
 * lists of the tasks most likely to hold work.
 * Replace `loadMyWork` with a single request once the API offers one.
 */

import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { Job, Project, Task } from './api-client';
import { jobsQuery, tasksQuery } from './queries';

const PROJECTS_AT_ONCE = 20;
const MAX_PROJECTS = 100;
/** Per round of projects. */
const MAX_TASKS = 24;
const PARALLEL = 6;
const SHOWN = 4;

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
  openTasks: number;
  annotatedImages: number;
  totalImages: number;
  /** How many projects were looked through, newest first. */
  scannedProjects: number;
}

async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += PARALLEL) {
    results.push(...(await Promise.all(items.slice(start, start + PARALLEL).map(run))));
  }
  return results;
}

/** Returned work first, then what was begun, then what was handed out. */
const urgency = (job: Job): number =>
  job.rejection_reason ? 0 : job.status === 'in_progress' ? 1 : job.status === 'assigned' ? 2 : 3;

const isOpen = (job: Job) => ['pending', 'assigned', 'in_progress', 'rejected'].includes(job.status);

async function loadMyWork(client: QueryClient, userId: string, projects: Project[]): Promise<MyWork> {
  const next: WorkItem[] = [];
  const toReview: WorkItem[] = [];
  const work: MyWork = { next, toReview, openTasks: 0, annotatedImages: 0, totalImages: 0, scannedProjects: 0 };
  const limit = Math.min(projects.length, MAX_PROJECTS);

  while (work.scannedProjects < limit && next.length + toReview.length === 0) {
    const round = projects.slice(work.scannedProjects, work.scannedProjects + PROJECTS_AT_ONCE);
    work.scannedProjects += round.length;
    // One project that fails must not hide the work in the others.
    const taskLists = await inBatches(round, async (project) => ({
      project,
      tasks: await client.fetchQuery(tasksQuery(project.id)).catch((): Task[] => []),
    }));
    const tasks = taskLists.flatMap(({ project, tasks }) => tasks.map((task) => ({ project, task })));
    const open = tasks.filter(({ task }) => task.status !== 'approved');
    work.openTasks += open.length;
    work.annotatedImages += tasks.reduce((sum, { task }) => sum + task.annotated_images, 0);
    work.totalImages += tasks.reduce((sum, { task }) => sum + task.total_images, 0);

    const isMine = (task: Task) =>
      task.assignee_id === userId || !!task.job_assignees?.some(({ id }) => id === userId);
    const candidates = open
      .filter(({ task }) => task.total_images > 0)
      .sort((a, b) => Number(isMine(b.task)) - Number(isMine(a.task)))
      .slice(0, MAX_TASKS);
    await collectJobs(client, userId, candidates, next, toReview);
  }
  next.sort((a, b) => urgency(a.job) - urgency(b.job));

  return { ...work, next: next.slice(0, SHOWN), toReview: toReview.slice(0, SHOWN) };
}

/** Adds the user's own jobs and the ones to review among these tasks, until there are enough to show. */
async function collectJobs(
  client: QueryClient,
  userId: string,
  candidates: Pick<WorkItem, 'project' | 'task'>[],
  next: WorkItem[],
  toReview: WorkItem[]
) {
  let looked = 0;
  while (looked < candidates.length && (next.length < SHOWN || toReview.length < SHOWN)) {
    const batch = candidates.slice(looked, looked + PARALLEL);
    looked += batch.length;
    const lists = await Promise.all(
      batch.map(({ task }) => client.fetchQuery(jobsQuery(task.id)).catch((): Job[] => []))
    );
    lists.forEach((jobs, index) => {
      const { project, task } = batch[index];
      for (const job of jobs) {
        if (job.assignee_id === userId && isOpen(job)) next.push({ job, task, project });
        if (project.owner_id === userId && ['completed', 'review'].includes(job.status)) {
          toReview.push({ job, task, project });
        }
      }
    });
  }
}

export const myWorkQuery = (client: QueryClient, userId: string | undefined, projects: Project[] | undefined) =>
  queryOptions({
    queryKey: ['my-work', userId, projects?.map((project) => project.id)],
    queryFn: () => loadMyWork(client, userId!, projects!),
    enabled: !!userId && !!projects,
    staleTime: 60_000,
  });

/**
 * The cached reads that several pages share. A page that already has the data shows it at once and
 * refreshes it behind; route loaders use the same definitions, so hovering a link warms them.
 */

import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { adminApi, annotationsApi, authApi, imagesApi, jobsApi, membersApi, projectsApi, tasksApi, type Job, type Task } from './api-client';
import { byomClient } from './byom-client';
import { OBJECTS_QUERY_KEY } from './explore-cache';
import { modelServerClient } from './model-server-client';
import { outdateAnnotations, tellOtherTabs } from './other-tabs';
import { qcClient } from './qc-client';
import { retried } from './retry';
import { storageClient } from './storage-client';

/** Work moves on in other tabs and by other people: cached data is shown, then checked again. */
const LIVE = 10_000;

/** Whether this install has no account yet. */
export const firstUserQuery = queryOptions({
  queryKey: ['is-first-user'],
  queryFn: async () => (await authApi.checkFirstUser()).is_first_user,
  retry: false,
});

export const projectsQuery = (includeArchived = false) =>
  queryOptions({
    queryKey: ['projects', { includeArchived }],
    queryFn: () => projectsApi.list(includeArchived),
    staleTime: LIVE,
  });

export const projectQuery = (projectId: string | number) =>
  queryOptions({
    queryKey: ['project', String(projectId)],
    queryFn: () => projectsApi.get(Number(projectId)),
    staleTime: LIVE,
  });

export const tasksQuery = (projectId: string | number, includeArchived = false) =>
  queryOptions({
    queryKey: ['tasks', String(projectId), { includeArchived }],
    queryFn: () => tasksApi.list(Number(projectId), undefined, includeArchived),
    staleTime: LIVE,
  });

/** Part of the projects, because it changes when one is archived, deleted or renamed. The key names the user, so that somebody who signs in next never sees the work of another. */
export const myWorkQuery = (userId: string | undefined) =>
  queryOptions({
    queryKey: ['projects', 'my-work', userId],
    queryFn: () => jobsApi.mine(),
    enabled: !!userId,
    staleTime: LIVE,
  });

export const taskQuery = (taskId: string | number) =>
  queryOptions({
    queryKey: ['task', String(taskId)],
    queryFn: () => tasksApi.get(String(taskId)),
    staleTime: LIVE,
  });

export const jobsQuery = (taskId: string | number, includeArchived = false) =>
  queryOptions({
    queryKey: ['jobs', String(taskId), { includeArchived }],
    queryFn: () => jobsApi.list(String(taskId), undefined, includeArchived),
    staleTime: LIVE,
  });

export const membersQuery = (projectId: string | number) =>
  queryOptions({
    queryKey: ['members', String(projectId)],
    queryFn: () => membersApi.list(Number(projectId)),
  });

export const usersQuery = queryOptions({
  queryKey: ['users'],
  queryFn: () => adminApi.listUsers(),
  staleTime: LIVE,
});

export const storageQuery = queryOptions({
  queryKey: ['storage-connections'],
  queryFn: () => storageClient.list(),
  staleTime: LIVE,
});

export const reviewsQuery = queryOptions({
  queryKey: ['reviews'],
  queryFn: () => qcClient.listSessions(),
  staleTime: LIVE,
});

/** The models that are turned on. */
export const modelsQuery = queryOptions({
  queryKey: ['byom-models', 'all'],
  queryFn: async () => (await byomClient.listModels(false)).models,
  staleTime: LIVE,
});

/** The files on the model server. */
export const modelFilesQuery = queryOptions({
  queryKey: ['model-files'],
  queryFn: () => modelServerClient.listModels(),
  staleTime: LIVE,
  retry: false,
});

/** One job with the labels of its project, as the annotation page needs it. */
export const jobDetailQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['job', jobId],
    queryFn: () => retried(() => jobsApi.get(jobId)),
    staleTime: LIVE,
    retry: false,
  });

export const jobImagesQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['job-images', jobId],
    queryFn: async () => (await retried(() => imagesApi.listAllForJob(jobId))).images,
    staleTime: LIVE,
    retry: false,
  });

/** The annotations of one image, with the time they were asked for: what was drawn or saved since then goes over them. The annotation page takes them out as soon as it has them, because it keeps its own from there on. */
export const imageAnnotationsQuery = (jobImageId: string) =>
  queryOptions({
    queryKey: ['image-annotations', jobImageId],
    queryFn: async () => {
      const since = Date.now();
      return { since, annotations: await retried(() => annotationsApi.getForImage(jobImageId)) };
    },
    staleTime: LIVE,
    gcTime: LIVE,
    retry: false,
  });

/** Put a changed task into every cached list that holds it. */
export function patchCachedTask(client: QueryClient, projectId: string, taskId: number, change: Partial<Task>) {
  client.setQueriesData<Task[]>({ queryKey: ['tasks', projectId] }, (tasks) =>
    tasks?.map((task) => (task.id === taskId ? { ...task, ...change } : task))
  );
}

/** Put a changed job into every cached list that holds it. */
export function patchCachedJob(client: QueryClient, taskId: string, jobId: string, change: Partial<Job>) {
  client.setQueriesData<Job[]>({ queryKey: ['jobs', taskId] }, (jobs) =>
    jobs?.map((job) => (job.id === jobId ? { ...job, ...change } : job))
  );
}

/** After the server changed many shapes at once: everything that shows them, here and in other tabs, and what a row fetched ahead of its job. */
export function invalidateShapes(client: QueryClient) {
  outdateAnnotations(client, []);
  for (const name of ['image-annotations', OBJECTS_QUERY_KEY]) void client.invalidateQueries({ queryKey: [name] });
  tellOtherTabs();
}

/** After jobs or tasks changed: their lists, the counts on the project page and the overview. */
export function invalidateWork(client: QueryClient, projectId?: string) {
  void client.invalidateQueries({ queryKey: ['tasks'] });
  void client.invalidateQueries({ queryKey: ['jobs'] });
  void client.invalidateQueries({ queryKey: ['job'] });
  void client.invalidateQueries({ queryKey: ['job-images'] });
  void client.invalidateQueries({ queryKey: ['task'] });
  void client.invalidateQueries({ queryKey: ['projects', 'my-work'] });
  // Without a project: the figures of every overview, but not the projects themselves
  void client.invalidateQueries(projectId ? { queryKey: ['project', projectId] } : { predicate: ({ queryKey }) => queryKey[0] === 'project' && ['overview', 'history'].includes(queryKey[2] as string) });
}

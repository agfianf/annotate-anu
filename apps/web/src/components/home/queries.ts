/** What the home page reads: the work of one person. */

import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { Job, Project, Task } from '@/lib/api-client';
import { loadMyWork } from '@/lib/my-work';
import { jobsQuery, tasksQuery } from '@/lib/queries';

export const myWorkQuery = (client: QueryClient, userId: string | undefined, projects: Project[] | undefined) =>
  queryOptions({
    queryKey: ['my-work', userId, projects?.map((project) => project.id)],
    queryFn: () =>
      loadMyWork(
        {
          tasks: (projectId) => client.fetchQuery(tasksQuery(projectId)).catch((): Task[] => []),
          jobs: (taskId) => client.fetchQuery(jobsQuery(taskId)).catch((): Job[] => []),
        },
        userId!,
        projects!
      ),
    enabled: !!userId && !!projects,
    staleTime: 60_000,
  });

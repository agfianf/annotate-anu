/** What the home page reads: the work of one person, and a picture for each job and project. */

import { queryOptions, useQueries, type QueryClient } from '@tanstack/react-query';
import type { Job, Project, Task } from '@/lib/api-client';
import { loadMyWork } from '@/lib/my-work';
import { PREVIEW_IDS, previewsQuery, type PreviewPicture } from '@/lib/previews';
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

export interface Pictures {
  /** Undefined while it loads, null when there is none. */
  of: (id: number | string) => PreviewPicture | null | undefined;
  /** None of the first ones has a picture, or the server does not know them: leave the room for pictures out. */
  isBare: boolean;
}

/** One picture for each project or job. The first `atFirst` are asked for on their own, so that showing more keeps the pictures that are there. */
export function usePictures(of: 'projects' | 'jobs', ids: number[], atFirst: number): Pictures {
  const groups = [ids.slice(0, atFirst)];
  for (let start = atFirst; start < ids.length; start += PREVIEW_IDS) groups.push(ids.slice(start, start + PREVIEW_IDS));
  const answers = useQueries({ queries: groups.map((group) => previewsQuery(of, group, 1)) });
  const [first] = answers;
  return {
    of: (id) => {
      const answer = answers[groups.findIndex((group) => group.includes(Number(id)))];
      return answer?.data ? (answer.data[id]?.[0] ?? null) : !answer || answer.isError ? null : undefined;
    },
    isBare: first.isError || (!!first.data && !groups[0].some((id) => first.data[id]?.length)),
  };
}

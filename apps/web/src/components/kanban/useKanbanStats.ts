/** The tasks of each column in their order, with the number of their jobs. */

import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import { groupBySplit, sortTasks, type TaskSort } from '@/components/tasks/task-list';
import type { Task } from '@/lib/api-client';
import { jobsQuery } from '@/lib/queries';
import type { KanbanTaskWithStats } from './types';

export function useKanbanStats(tasks: Task[], sort: TaskSort) {
  // Only the number of jobs needs a request per task, so the board is shown at once and those numbers follow. The job lists stay cached for the details and the jobs page.
  const jobCounts = useQueries({
    // That number hardly ever changes. Without a longer wait, clearing the filter would ask for the jobs of every task again.
    queries: tasks.map((task) => ({ ...jobsQuery(task.id), staleTime: 5 * 60_000 })),
    combine: (results) => results.map((result) => result.data?.length),
  });

  return useMemo(
    () => groupBySplit(sortTasks(tasks.map((task, index): KanbanTaskWithStats => ({ ...task, job_count: jobCounts[index] })), sort)),
    [tasks, jobCounts, sort]
  );
}

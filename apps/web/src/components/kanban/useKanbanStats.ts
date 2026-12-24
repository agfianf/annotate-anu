/**
 * useKanbanStats Hook
 * Fetches and computes stats for Kanban columns
 */

import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Task } from '@/lib/api-client';
import { percent } from '@/lib/format';
import { jobsQuery } from '@/lib/queries';
import type { KanbanTaskWithStats, ColumnStats } from './types';
import { SPLIT_ORDER } from './types';

export type SortField = 'created_at' | 'updated_at';
export type SortOrder = 'asc' | 'desc';

interface UseKanbanStatsResult {
  tasksWithStats: KanbanTaskWithStats[];
  tasksBySplit: Record<string, KanbanTaskWithStats[]>;
  columnStats: Record<string, ColumnStats>;
  isLoading: boolean;
}

// Empty stats for columns with no tasks
const EMPTY_STATS: ColumnStats = {
  taskCount: 0,
  jobCount: 0,
  imageCount: 0,
  annotatedCount: 0,
  completionPercentage: 0,
};

export function useKanbanStats(
  tasks: Task[],
  sortField: SortField = 'created_at',
  sortOrder: SortOrder = 'desc'
): UseKanbanStatsResult {
  // The task list already knows the images. Only the number of jobs needs a request per task, so
  // the board is shown at once and those numbers follow. The job lists stay cached for the job page.
  const jobLists = useQueries({
    queries: tasks.map((task) => jobsQuery(task.id)),
    combine: (results) => ({
      counts: results.map((result) => result.data?.length),
      isLoading: results.some((result) => result.isPending),
    }),
  });

  const tasksWithStats = useMemo(
    () =>
      tasks.map(
        (task, index): KanbanTaskWithStats => ({
          ...task,
          job_count: jobLists.counts[index],
          completion_percentage: percent(task.annotated_images, task.total_images),
        })
      ),
    [tasks, jobLists.counts]
  );

  // Group tasks by split and apply sorting
  const tasksBySplit = useMemo(() => {
    const groups: Record<string, KanbanTaskWithStats[]> = {
      null: [],
      train: [],
      val: [],
      test: [],
    };

    // Group by split
    for (const task of tasksWithStats) {
      const key = task.split === null ? 'null' : task.split;
      groups[key].push(task);
    }

    // Sort each group
    const compareFn = (a: KanbanTaskWithStats, b: KanbanTaskWithStats) => {
      const aDate = new Date(a[sortField]).getTime();
      const bDate = new Date(b[sortField]).getTime();
      return sortOrder === 'desc' ? bDate - aDate : aDate - bDate;
    };

    for (const key in groups) {
      groups[key].sort(compareFn);
    }

    return groups;
  }, [tasksWithStats, sortField, sortOrder]);

  // Compute column stats
  const columnStats = useMemo(() => {
    const stats: Record<string, ColumnStats> = {};

    for (const split of SPLIT_ORDER) {
      const key = split === null ? 'null' : split;
      const columnTasks = tasksBySplit[key];

      if (columnTasks.length === 0) {
        stats[key] = EMPTY_STATS;
        continue;
      }

      const taskCount = columnTasks.length;
      const jobCount = columnTasks.reduce((sum, t) => sum + (t.job_count ?? 0), 0);
      const imageCount = columnTasks.reduce((sum, t) => sum + t.total_images, 0);
      const annotatedCount = columnTasks.reduce((sum, t) => sum + t.annotated_images, 0);
      const completionPercentage = percent(annotatedCount, imageCount);

      stats[key] = {
        taskCount,
        jobCount,
        imageCount,
        annotatedCount,
        completionPercentage,
      };
    }

    return stats;
  }, [tasksBySplit]);

  return {
    tasksWithStats,
    tasksBySplit,
    columnStats,
    isLoading: jobLists.isLoading,
  };
}

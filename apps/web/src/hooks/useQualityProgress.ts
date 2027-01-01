/**
 * React Query hook for quality processing progress tracking
 * Polls the backend for real-time progress updates during quality metrics processing.
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { analyticsApi } from '@/lib/analytics-client';
import { refreshBoards } from '@/lib/board-queries';

interface UseQualityProgressOptions {
  projectId: string;
  enabled?: boolean;
}

/**
 * Hook to track quality processing progress with automatic polling.
 * Polls every second while processing is active.
 */
export function useQualityProgress({
  projectId,
  enabled = true,
}: UseQualityProgressOptions) {
  const queryClient = useQueryClient();

  // Progress polling query
  const {
    data: progress,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ['quality-progress', projectId],
    queryFn: () => analyticsApi.getQualityProgress(projectId),
    enabled: enabled && !!projectId,
    // Poll every second, which is how often the numbers change, while processing is active, stop when done
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'processing' || status === 'pending' ? 1000 : false;
    },
    staleTime: 500,
    gcTime: 60000, // Keep in cache for 1 minute
  });

  // Cancel job mutation
  const cancelJobMutation = useMutation({
    mutationFn: () => analyticsApi.cancelQualityJob(projectId),
    onSuccess: () => {
      // Invalidate both progress and stats queries
      queryClient.invalidateQueries({ queryKey: ['quality-progress', projectId] });
      refreshBoards(queryClient, projectId);
    },
  });

  // Start job mutation
  const startJobMutation = useMutation({
    mutationFn: (batchSize: number = 50) => analyticsApi.startQualityJob(projectId, batchSize),
    onSuccess: () => {
      // A stop that failed was about the job before
      cancelJobMutation.reset();
      // Invalidate progress query to start polling
      queryClient.invalidateQueries({ queryKey: ['quality-progress', projectId] });
    },
  });

  // Derive useful state
  const isProcessing = progress?.status === 'processing' || progress?.status === 'pending';
  const isComplete = progress?.status === 'completed';
  const isFailed = progress?.status === 'failed';
  const isCancelled = progress?.status === 'cancelled';
  // isIdle: no active job running - includes terminal states where a new job can start
  const isIdle = !progress || ['idle', 'completed', 'failed', 'cancelled'].includes(progress.status);

  return {
    // Progress data
    progress,
    isLoading,
    isFetching,
    error,
    refetch,

    // Derived state
    isProcessing,
    isComplete,
    isFailed,
    isCancelled,
    isIdle,

    // Job actions
    startJob: startJobMutation.mutate,
    startJobAsync: startJobMutation.mutateAsync,
    isStarting: startJobMutation.isPending,
    startError: startJobMutation.error,

    cancelJob: cancelJobMutation.mutate,
    cancelJobAsync: cancelJobMutation.mutateAsync,
    isCancelling: cancelJobMutation.isPending,
    cancelError: cancelJobMutation.error,

    // Convenience accessors (with defaults)
    processed: progress?.processed ?? 0,
    failed: progress?.failed ?? 0,
    total: progress?.total ?? 0,
    remaining: progress?.remaining ?? 0,
    progressPct: progress?.progress_pct ?? 0,
    status: progress?.status ?? 'idle',
    jobId: progress?.job_id ?? null,
    startedAt: progress?.started_at ?? null,
    isStalled: isProcessing && (progress?.is_stalled ?? false),
  };
}

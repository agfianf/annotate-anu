/**
 * React Query hook for fetching annotation analysis (consolidated)
 * Combines: Annotation Coverage + Spatial Heatmap
 */

import { useQuery } from '@tanstack/react-query';
import { analyticsApi } from '@/lib/analytics-client';

interface UseAnnotationAnalysisOptions {
  projectId: string;
  gridSize?: number;
  enabled?: boolean;
}

/**
 * Hook to fetch annotation analysis for the consolidated analytics panel
 * Shows full dataset stats (does not refetch when filters change)
 */
export function useAnnotationAnalysis({
  projectId,
  gridSize = 10,
  enabled = true,
}: UseAnnotationAnalysisOptions) {
  return useQuery({
    queryKey: ['annotation-analysis', projectId, gridSize],
    queryFn: ({ signal }) => analyticsApi.getAnnotationAnalysis(projectId, {}, gridSize, signal),
    enabled: enabled && !!projectId,
    staleTime: 300000, // Cache for 5 minutes
    gcTime: 600000, // Keep in cache for 10 minutes
  });
}

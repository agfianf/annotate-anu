/** How far the annotation is, how many objects the images have and where on the images they are. */

import { ErrorState } from '@/components/ui/PageState';
import type { PanelProps } from '@/types/analytics';
import { useAnnotationAnalysis } from '@/hooks/useAnnotationAnalysis';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { PanelSkeleton } from '../PanelSkeleton';
import { PanelContainer } from '../shared/PanelComponents';
import { CoverageSection } from './annotation-analysis/CoverageSection';
import { SpatialHeatmap } from './annotation-analysis/SpatialHeatmap';

export default function AnnotationAnalysisPanel({ projectId, onFilterUpdate }: PanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const { data, error, isFetching, refetch } = useAnnotationAnalysis({ projectId, enabled: !!projectId });

  if (!data) {
    return error ? <ErrorState title="Could not load the analysis" error={error} onRetry={() => void refetch()} isRetrying={isFetching} /> : <PanelSkeleton />;
  }

  return (
    <PanelContainer>
      <CoverageSection data={data} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />
      <SpatialHeatmap data={data} />
    </PanelContainer>
  );
}

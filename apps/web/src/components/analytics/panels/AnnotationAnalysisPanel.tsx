/**
 * Annotation Analysis Panel (Consolidated)
 * Combines: Annotation Coverage + Spatial Heatmap
 */

import { Tag } from '@/components/ui/icons';
import type { PanelProps } from '@/types/analytics';
import { useAnnotationAnalysis } from '@/hooks/useAnnotationAnalysis';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { PanelContainer, PanelLoadingState, PanelErrorState, PanelEmptyState } from '../shared/PanelComponents';
import { CoverageSection } from './annotation-analysis/CoverageSection';
import { SpatialHeatmap } from './annotation-analysis/SpatialHeatmap';

/**
 * Annotation Analysis Panel Component (Consolidated)
 */
export default function AnnotationAnalysisPanel({
  projectId,
  onFilterUpdate,
}: PanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const { data, isLoading, error } = useAnnotationAnalysis({
    projectId,
    enabled: !!projectId,
  });

  if (isLoading) return <PanelLoadingState message="Loading annotation analysis..." />;
  if (error) return <PanelErrorState message={(error as Error).message} />;
  if (!data) return <PanelEmptyState icon={Tag} message="No annotation data" />;

  return (
    <PanelContainer>
      <CoverageSection data={data} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />
      <SpatialHeatmap data={data} />
    </PanelContainer>
  );
}

/**
 * Panel Registry
 * Single source of truth for all available panel types
 */

import { lazy } from 'react';
import { BarChart3, Target } from '@/components/ui/icons';
import type { PanelDefinition, PanelType } from '@/types/analytics';

/**
 * Panel registry - add new panel types here
 */
export const PANEL_REGISTRY: Record<PanelType, PanelDefinition> = {
  'dataset-stats': {
    type: 'dataset-stats',
    name: 'Dataset Statistics',
    description: 'Comprehensive stats: tags, dimensions, class balance, quality',
    icon: BarChart3,
    component: lazy(() => import('./panels/EnhancedDatasetStatsPanel')),
  },
  'annotation-analysis': {
    type: 'annotation-analysis',
    name: 'Annotation Analysis',
    description: 'Coverage metrics and spatial distribution heatmap',
    icon: Target,
    component: lazy(() => import('./panels/AnnotationAnalysisPanel')),
  },
};

/**
 * Get panel definition by type
 */
export function getPanelDefinition(type: PanelType): PanelDefinition {
  return PANEL_REGISTRY[type];
}

/** Saved layouts can name panels that no longer exist. */
export function isPanelType(type: string): type is PanelType {
  return Object.hasOwn(PANEL_REGISTRY, type);
}

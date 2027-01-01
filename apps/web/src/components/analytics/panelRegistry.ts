/**
 * Panel Registry
 * Single source of truth for all available panel types
 */

import { lazy } from 'react';
import { BarChart3, Shapes, Target } from '@/components/ui/icons';
import type { PanelDefinition, PanelType } from '@/types/analytics';

export type { BoardProps } from '@/types/analytics';

/**
 * Panel registry - add new panel types here
 */
export const PANEL_REGISTRY: Record<PanelType, PanelDefinition> = {
  'dataset-stats': {
    type: 'dataset-stats',
    name: 'Images',
    description: 'Red, green and blue, brightness, sharpness, sizes, problems and tags',
    icon: BarChart3,
    component: lazy(() => import('./boards/ImageBoard')),
  },
  'object-stats': {
    type: 'object-stats',
    name: 'Objects',
    description: 'The pixels inside each box and polygon: red, green and blue, brightness, sharpness and size',
    icon: Shapes,
    component: lazy(() => import('./boards/ObjectBoard')),
  },
  'annotation-analysis': {
    type: 'annotation-analysis',
    name: 'Annotations',
    description: 'Heatmaps of boxes and polygons, their sizes and shapes, and the labels',
    icon: Target,
    component: lazy(() => import('./boards/AnnotationBoard')),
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

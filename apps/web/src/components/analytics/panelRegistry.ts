/** The boards of charts, in the order of their tabs. */

import { lazy } from 'react';
import { BarChart3, Shapes, Target } from '@/components/ui/icons';
import type { PanelDefinition, PanelType } from '@/types/analytics';

export type { BoardProps } from '@/types/analytics';

export const PANEL_REGISTRY: Record<PanelType, PanelDefinition> = {
  'dataset-stats': {
    type: 'dataset-stats',
    name: 'Images',
    description: 'Sizes, channels and formats of the images, their light and color, problems and tags',
    icon: BarChart3,
    component: lazy(() => import('./boards/ImageBoard')),
  },
  'object-stats': {
    type: 'object-stats',
    name: 'Objects',
    description: 'The pixels inside each box and polygon: size, red, green and blue, brightness and sharpness',
    icon: Shapes,
    component: lazy(() => import('./boards/ObjectBoard')),
  },
  'annotation-analysis': {
    type: 'annotation-analysis',
    name: 'Annotations',
    description: 'What is annotated, the labels, and where the boxes and polygons are, how large and of which shape',
    icon: Target,
    component: lazy(() => import('./boards/AnnotationBoard')),
  },
};

/** Saved layouts can name panels that no longer exist. */
export function isPanelType(type: string): type is PanelType {
  return Object.hasOwn(PANEL_REGISTRY, type);
}

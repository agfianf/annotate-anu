/** The panels about what was annotated: mistakes, objects and images. */

import type { PanelKind } from '../panel';
import { AnnotationChartsEnd, ImageChartsEnd } from './figure-parts';
import { HeatPanel } from './HeatPanel';
import { LightPanel, SizesPanel, TagsEnd, TagsPanel } from './ImagePanels';
import { LabelsPanel } from './LabelsPanel';
import { LookEnd, LookPanel } from './LookPanel';
import { PairsPanel, PerImagePanel, SourceEnd, SourcePanel } from './ObjectPanels';

export const FIGURES_PANELS: PanelKind[] = [
  { id: 'odd', title: 'Needs a look', group: 'Work', span: 12, sketch: [8, 1, 3, 9, 2], Body: LookPanel, End: LookEnd },
  { id: 'labels', title: 'Labels and sizes', group: 'Objects', span: 7, sketch: [9, 4, 3, 2, 1], Body: LabelsPanel, End: AnnotationChartsEnd },
  { id: 'perimg', title: 'Objects on an image', group: 'Objects', span: 5, sketch: [3, 7, 9, 5, 2], Body: PerImagePanel, End: AnnotationChartsEnd },
  { id: 'heat', title: 'Where objects are', group: 'Objects', span: 6, sketch: [4, 8, 9, 8, 4], Body: HeatPanel, End: AnnotationChartsEnd },
  { id: 'by', title: 'By people or a model', group: 'Objects', span: 6, sketch: [9, 4], Body: SourcePanel, End: SourceEnd },
  { id: 'pair', title: 'Labels seen together', group: 'Objects', span: 6, sketch: [9, 8, 7, 2], Body: PairsPanel, End: AnnotationChartsEnd },
  { id: 'images', title: 'Light and sharpness', group: 'Images', span: 7, sketch: [2, 6, 9, 6, 2], Body: LightPanel, End: ImageChartsEnd },
  { id: 'tags', title: 'Tags', group: 'Images', span: 6, sketch: [9, 3, 4, 1], Body: TagsPanel, End: TagsEnd },
  { id: 'sizes', title: 'Image sizes', group: 'Images', span: 6, sketch: [9, 2, 1], Body: SizesPanel, End: ImageChartsEnd },
];

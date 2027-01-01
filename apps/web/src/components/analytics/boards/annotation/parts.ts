/** What the charts of the boxes and polygons share. */

import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { AnnotationBoardData } from '@/types/explore-boards';
import type { BoardProps } from '../../panelRegistry';
import type { Measure } from '../range-logic';

export const BOX = 'var(--chart-box)';
export const POLYGON = 'var(--chart-polygon)';
export const KINDS = {
  box: { color: BOX, noun: ['box', 'boxes'] as [string, string] },
  polygon: { color: POLYGON, noun: ['polygon', 'polygons'] as [string, string] },
};
export type Kind = keyof typeof KINDS;

export const pixels = (value: number) => `${Math.round(value).toLocaleString()} px`;

/** As the COCO benchmark divides them: small below 32 pixels, large from 96. */
export const SIZE_LIMITS = [32, 96];
export const SIZE_INFO = 'The side of a square with the same area, in pixels of the image. The lines are where COCO begins to call an object medium (32) and large (96). The scale is logarithmic.';
/** Below a chart of sizes, the limits first. */
export const SIZE_TICKS = [32, 96, 4, 300, 1000, 10, 3000];
/** The side of a square is hardly ever a whole number of pixels. */
export const OBJECT_PIXELS: Measure = { digits: 0, unit: 'px' };

export interface PartProps {
  board: AnnotationBoardData;
  /** The same for all images of the project. */
  all: AnnotationBoardData;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
  className: string;
}

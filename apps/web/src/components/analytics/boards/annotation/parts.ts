/** What the charts of the boxes and polygons share. */

import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { AnnotationBoardData } from '@/types/explore-boards';
import type { BoardProps } from '../../panelRegistry';

export const BOX = 'var(--chart-box)';
export const POLYGON = 'var(--chart-polygon)';
export const KINDS = {
  box: { color: BOX, noun: ['box', 'boxes'] as [string, string] },
  polygon: { color: POLYGON, noun: ['polygon', 'polygons'] as [string, string] },
};
export type Kind = keyof typeof KINDS;

export const pixels = (value: number) => `${Math.round(value).toLocaleString()} px`;

export interface PartProps {
  board: AnnotationBoardData;
  /** The same for all images of the project. */
  all: AnnotationBoardData;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
  className: string;
}

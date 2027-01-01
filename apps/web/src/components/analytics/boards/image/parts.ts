/** What the charts of the images share. */

import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import type { ImageBoardData } from '@/types/explore-boards';
import type { BoardProps } from '../../panelRegistry';

export interface PartProps {
  board: ImageBoardData;
  all: ImageBoardData;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
}

export const score = (value: number) => value.toFixed(2);

/** Of a chart with its own filter set, which draws the images outside of it too. */
export const chosenImages = (board: { total: number }) => `${plural(board.total, 'image')} chosen`;

/** The same charts of colors and light are there twice: for whole images, and for the pixels inside each object. */

import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import type { Bars, ImageBars, ObjectBoardData, PixelBars } from '@/types/explore-boards';
import { countChosen, type RangeOf } from '../board-logic';

export interface Subject {
  one: string;
  many: string;
  /** What the filter of a number is called. */
  filterOf: (name: ImageBars | 'warmth') => RangeOf;
}

export const IMAGES: Subject = { one: 'image', many: 'images', filterOf: (name) => name };
export const OBJECTS: Subject = { one: 'object', many: 'objects', filterOf: (name) => `object_${name as PixelBars | 'warmth'}` };

/** What a chart says while its own filter is set, because it also draws what is outside of it. */
export const inChoice = ({ one, many, filterOf }: Subject, name: ImageBars, bars: Bars, filters: ImageFilterContract) => {
  const count = countChosen(filterOf(name), bars, filters);
  return count === null ? null : `${plural(count, one, many)} chosen`;
};

const PIXELS = ['red', 'green', 'blue', 'brightness', 'contrast', 'laplacian', 'colorfulness'] as const;

/** The numbers of the objects under the names of those of the images. */
export const asColors = ({ bars, ...board }: ObjectBoardData) => ({ ...board, bars: Object.fromEntries(PIXELS.map((name) => [name, bars[`object_${name}`]])) as Record<PixelBars, Bars> });

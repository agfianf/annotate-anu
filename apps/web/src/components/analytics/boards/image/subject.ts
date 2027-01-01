/** The same charts of colors and light are there twice: for whole images, and for the pixels inside each object. */

import type { Bars, ImageBars, ObjectBoardData, PixelBars } from '@/types/explore-boards';
import type { RangeOf } from '../board-logic';

export interface Subject {
  one: string;
  many: string;
  /** What the filter of a number is called. */
  filterOf: (name: ImageBars | 'warmth') => RangeOf;
}

export const IMAGES: Subject = { one: 'image', many: 'images', filterOf: (name) => name };
export const OBJECTS: Subject = { one: 'object', many: 'objects', filterOf: (name) => `object_${name as PixelBars | 'warmth'}` };

const PIXELS = ['red', 'green', 'blue', 'brightness', 'contrast', 'laplacian', 'colorfulness'] as const;

/** The numbers of the objects under the names of those of the images. */
export const asColors = ({ bars, ...board }: ObjectBoardData) => ({ ...board, bars: Object.fromEntries(PIXELS.map((name) => [name, bars[`object_${name}`]])) as Record<PixelBars, Bars> });

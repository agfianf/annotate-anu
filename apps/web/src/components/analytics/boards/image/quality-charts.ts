/** The charts of what the quality check measures, one number each. */

import type { Bars, ImageBars, PixelBars } from '@/types/explore-boards';
import { countBelow, countFrom } from '../board-logic';
import type { ChartWords } from '../Histogram';
import { score } from './parts';
import { IMAGES, OBJECTS, type Subject } from './subject';

interface ImageChart extends ChartWords {
  name: ImageBars;
  words: [number, string][];
  zones?: [number, number][];
  finding: (bars: Bars) => string;
}

/** Where a distance of two images begins to count as a copy, in the quality check as well. */
const NEAR_COPY = 7 / 64;

/** Of the images or of the objects. What is measured of whole images alone comes last. */
function charts({ one, many }: Subject): ImageChart[] {
  const counted = (count: number, isSo: string, areSo: string, none: string) => (count === 0 ? none : count === 1 ? `1 ${one} ${isSo}` : `${count.toLocaleString()} ${many} ${areSo}`);
  return [
    {
      name: 'brightness',
      title: 'Brightness',
      info: 'The average of all pixels, from 0 for black to 1 for white. Below 0.15 and above 0.85 the quality check calls an image a problem.',
      format: score,
      words: [[0, 'dark'], [0.5, '0.5'], [1, 'bright']],
      zones: [[0, 0.15], [0.85, 1]],
      finding: (bars) => {
        const [dark, bright] = [countBelow(bars, 0.15), countFrom(bars, 0.85)];
        const found = [dark > 0 && `${dark.toLocaleString()} too dark`, bright > 0 && `${bright.toLocaleString()} too bright`].filter(Boolean);
        return found.length > 0 ? found.join(', ') : `No ${one} is too dark or too bright`;
      },
    },
    {
      name: 'laplacian',
      title: 'Sharpness',
      info: `How strong the edges in an ${one} are (the variance of its Laplacian). Below 75 the quality check calls an image blurred. The scale is logarithmic.`,
      format: (value) => Math.round(value).toLocaleString(),
      words: [[18, 'blurred'], [500, '500'], [19000, 'sharp']],
      zones: [[18, 75]],
      finding: (bars) => counted(countBelow(bars, 75), 'is blurred', 'are blurred', `No ${one} is blurred`),
    },
    {
      name: 'contrast',
      title: 'Contrast',
      info: `How much the pixels of an ${one} differ in light. Below 0.15 the quality check calls an image flat.`,
      format: score,
      words: [[0, 'flat'], [0.5, '0.5'], [1, 'strong']],
      zones: [[0, 0.15]],
      finding: (bars) => counted(countBelow(bars, 0.15), 'is flat', 'are flat', `No ${one} is flat`),
    },
    {
      name: 'colorfulness',
      title: 'Colorfulness',
      info: `The distance between the strongest and the weakest of red, green and blue, on average over the ${one}.`,
      format: score,
      words: [[0, 'gray'], [0.25, '0.25'], [0.5, 'vivid']],
      finding: (bars) => counted(countBelow(bars, 0.02), 'is almost gray', 'are almost gray', `No ${one} is gray`),
    },
    {
      name: 'quality',
      title: 'Overall quality',
      info: 'Sharpness, brightness, contrast and uniqueness in one score.',
      format: score,
      words: [[0, 'poor'], [0.5, '0.5'], [1, 'excellent']],
      finding: ({ median }) => `Half of the ${many} score above ${score(median ?? 0)}`,
    },
    {
      name: 'uniqueness',
      title: 'Uniqueness',
      info: 'How different an image is from the one most like it in the project. Near 0 there is a copy of it.',
      format: score,
      words: [[0, 'a copy'], [0.32, '0.3'], [0.64, 'unlike others']],
      zones: [[-1, NEAR_COPY]],
      finding: (bars) => counted(countBelow(bars, NEAR_COPY), 'is nearly a copy', 'are nearly copies', `No two ${many} are nearly the same`),
    },
  ];
}

export const IMAGE_CHARTS = charts(IMAGES);
export const OBJECT_CHARTS = charts(OBJECTS).slice(0, 4) as (ImageChart & { name: PixelBars })[];

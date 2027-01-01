import { plural } from '@/lib/format';
import type { Bars, ObjectBars } from '@/types/explore-boards';
import { countBelow, countChosen, percentOf, placeOf, sum } from '../board-logic';
import { Histogram, type ChartWords } from '../Histogram';
import { AxisWords, Tile } from '../Tile';
import { KINDS, pixels, type PartProps } from './parts';

/** 1:2 is twice as tall as wide. */
const shape = (ratio: number) => (ratio < 1 ? `1:${(1 / ratio).toFixed(1)}` : `${ratio.toFixed(1)}:1`);

/** As the COCO benchmark divides them: small below 32 pixels, large from 96. */
const SIZE_LIMITS = [32, 96];
const SIZE_INFO = 'The side of a square with the same area, in pixels of the image. The lines are where COCO begins to call an object medium (32) and large (96). The scale is logarithmic.';

interface ObjectChart extends ChartWords {
  words: (edges: number[]) => [number, string][];
  finding: (bars: Bars) => string;
}

const sizeWords = (edges: number[]): [number, string][] => [[4, '4 px'], [32, '32'], [96, '96'], [edges.at(-1)!, Math.round(edges.at(-1)!).toLocaleString()]];
const share = (bars: Bars, limit: number, say: string) => (sum(bars.counts) === 0 ? 'None in these images' : `${percentOf(countBelow(bars, limit), sum(bars.counts))} ${say}`);

const CHARTS: Record<ObjectBars, ObjectChart> = {
  box_size: { title: 'Box size', info: SIZE_INFO, format: pixels, words: sizeWords, finding: (bars) => share(bars, 32, 'of the boxes are small') },
  polygon_size: { title: 'Polygon size', info: SIZE_INFO, format: pixels, words: sizeWords, finding: (bars) => share(bars, 32, 'of the polygons are small') },
  box_ratio: {
    title: 'Box shape',
    info: 'Width to height in pixels. In the middle are square boxes.',
    format: shape,
    words: (edges) => [[edges[0], 'tall'], [1, 'square'], [edges.at(-1)!, 'wide']],
    finding: (bars) => share(bars, 1, 'are taller than wide'),
  },
  polygon_points: {
    title: 'Polygon points',
    info: 'Few points make a rough outline, many a slow one. The scale is logarithmic.',
    format: (points) => Math.round(points).toLocaleString(),
    words: (edges) => [[edges[0], String(edges[0])], [16, '16'], [64, '64'], [edges.at(-1)!, String(edges.at(-1)!)]],
    finding: ({ median }) => (median === null ? 'None in these images' : `Half have ${Math.round(median).toLocaleString()} points or more`),
  },
  polygon_fill: {
    title: 'Polygon fill',
    info: 'How much of the box around a polygon it covers. Thin and bent objects are on the left. Near 100% it is a box drawn as a polygon.',
    format: (part) => `${Math.round(100 * part)}%`,
    words: () => [[0, '0%'], [0.5, '50%'], [1, '100%']],
    finding: ({ median }) => (median === null ? 'None in these images' : `Half fill more than ${Math.round(100 * median)}% of their box`),
  },
};

/** Boxes or polygons by one of their numbers. */
export function ObjectTile({ name, board, all, className, height = 'min-h-36', ...shared }: PartProps & { name: ObjectBars; height?: string }) {
  const { words, finding, ...chart } = CHARTS[name];
  const { color, noun } = KINDS[name.startsWith('box') ? 'box' : 'polygon'];
  const bars = board.bars[name];
  const inChoice = countChosen(name, bars, shared.filters);
  return (
    <Tile title={chart.title} info={chart.info} finding={inChoice === null ? finding(bars) : `${plural(inChoice, ...noun)} chosen`} end={inChoice === null && bars.median !== null && `median ${chart.format(bars.median)}`} className={className}>
      <Histogram name={name} words={{ ...chart, noun }} bars={bars} all={all.bars[name]} color={color} limits={name.endsWith('_size') ? SIZE_LIMITS : undefined} isWhole={name === 'polygon_points'} className={height} {...shared} />
      <AxisWords words={words(bars.edges).map(([value, word]) => [placeOf(bars.edges, value), word] as const)} />
    </Tile>
  );
}

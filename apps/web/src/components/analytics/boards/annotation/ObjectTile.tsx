import { plural } from '@/lib/format';
import type { Bars, ObjectBars } from '@/types/explore-boards';
import { countBelow, isChosen, percentOf, sum } from '../board-logic';
import { Histogram, type ChartWords } from '../Histogram';
import { COUNT, PERCENT, roughly, SCORE } from '../range-logic';
import { Tile } from '../Tile';
import { KINDS, OBJECT_PIXELS, SIZE_INFO, SIZE_LIMITS, SIZE_TICKS, type PartProps } from './parts';

interface ObjectChart extends ChartWords {
  finding: (bars: Bars) => string;
  /** The sentence has the median already. */
  saysMedian?: boolean;
}

const share = (bars: Bars, limit: number, say: string) => (sum(bars.counts) === 0 ? 'None in these images' : `${percentOf(countBelow(bars, limit), sum(bars.counts))} ${say}`);
const SIZE = { info: SIZE_INFO, measure: OBJECT_PIXELS, only: SIZE_TICKS };

const CHARTS: Record<ObjectBars, ObjectChart> = {
  box_size: { title: 'Box size', ...SIZE, noun: KINDS.box.noun, finding: (bars) => share(bars, 32, 'of the boxes are small') },
  polygon_size: { title: 'Polygon size', ...SIZE, noun: KINDS.polygon.noun, finding: (bars) => share(bars, 32, 'of the polygons are small') },
  box_ratio: {
    title: 'Box shape',
    info: 'Width divided by height, in pixels: 1 is square, 2 is twice as wide as tall. You can type 2:1 as well. The scale is logarithmic.',
    measure: SCORE,
    only: [1, 0.5, 2, 0.25, 4],
    words: ['tall', 'wide'],
    noun: KINDS.box.noun,
    finding: (bars) => share(bars, 1, 'are taller than wide'),
  },
  polygon_points: {
    title: 'Polygon points',
    info: 'Few points make a rough outline, many a slow one. The scale is logarithmic.',
    measure: COUNT,
    saysMedian: true,
    only: [10, 100, 30, 300, 3],
    noun: KINDS.polygon.noun,
    finding: ({ median }) => (median === null ? 'None in these images' : `Half have ${Math.round(median).toLocaleString()} points or more`),
  },
  polygon_fill: {
    title: 'Polygon fill',
    info: 'How much of the box around a polygon it covers. Thin and bent objects are on the left. Near 100% it is a box drawn as a polygon.',
    measure: PERCENT,
    saysMedian: true,
    noun: KINDS.polygon.noun,
    finding: ({ median }) => (median === null ? 'None in these images' : `Half fill more than ${Math.round(100 * median)}% of their box`),
  },
};

/** Boxes or polygons by one of their numbers. */
export function ObjectTile({ name, board, all, className, ...shared }: PartProps & { name: ObjectBars }) {
  const chart = CHARTS[name];
  const kind = name.startsWith('box') ? 'box' : 'polygon';
  const bars = board.bars[name];
  const hasChoice = isChosen(name, shared.filters);
  return (
    <Tile
      title={chart.title}
      info={chart.info}
      finding={hasChoice ? `${plural(kind === 'box' ? board.boxes : board.polygons, ...KINDS[kind].noun)} chosen` : chart.finding(bars)}
      end={!hasChoice && !chart.saysMedian && bars.median !== null && `median ${roughly(bars.median, chart.measure)}`}
      className={className}
    >
      <Histogram name={name} words={chart} bars={bars} all={all.bars[name]} color={KINDS[kind].color} limits={name.endsWith('_size') ? SIZE_LIMITS : undefined} {...shared} />
    </Tile>
  );
}

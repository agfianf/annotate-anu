import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { Bars } from '@/types/explore-boards';
import type { BoardProps } from '../../panelRegistry';
import { placeOf } from '../board-logic';
import { Histogram } from '../Histogram';
import { AxisWords, Tile } from '../Tile';
import type { IMAGE_CHARTS } from './quality-charts';
import { inChoice, type Subject } from './subject';

interface QualityTileProps {
  of: Subject;
  chart: (typeof IMAGE_CHARTS)[number];
  bars: Bars;
  all: Bars;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
  className: string;
}

/** Images or objects by one number of their pixels. */
export function QualityTile({ of, chart: { name, words, zones, finding, ...chart }, bars, all, className, ...shared }: QualityTileProps) {
  const choice = inChoice(of, name, bars, shared.filters);
  const { median } = bars;
  return (
    <Tile title={chart.title} info={chart.info} finding={choice ?? (median === null ? `No measured ${of.one} here` : finding(bars))} end={choice === null && median !== null && `median ${chart.format(median)}`} className={className}>
      <Histogram name={of.filterOf(name)} words={{ ...chart, noun: [of.one, of.many] }} bars={bars} all={all} zones={zones} className="min-h-32" {...shared} />
      <AxisWords words={words.map(([value, word]) => [placeOf(bars.edges, value), word] as const)} />
    </Tile>
  );
}

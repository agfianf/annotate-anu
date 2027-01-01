import { plural } from '@/lib/format';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { Bars } from '@/types/explore-boards';
import type { BoardProps } from '../../panelRegistry';
import { isChosen, leftOut, sum } from '../board-logic';
import { Histogram } from '../Histogram';
import { roughly } from '../range-logic';
import { Tile } from '../Tile';
import type { ImageChart } from './quality-charts';
import type { Subject } from './subject';

interface QualityTileProps {
  of: Subject;
  chart: ImageChart;
  bars: Bars;
  all: Bars;
  /** How many meet all filters. */
  count: number;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
  className: string;
}

/** Images or objects by one number of their pixels. */
export function QualityTile({ of, chart, bars, all, count, className, filters, onFilterUpdate }: QualityTileProps) {
  const name = of.filterOf(chart.name);
  const hasChoice = isChosen(name, filters);
  const { median } = bars;
  const finding = hasChoice ? `${plural(count, of.one, of.many)} chosen` : median === null ? `No measured ${of.one} here` : chart.finding(bars);
  return (
    // The overall score says its median in the sentence
    <Tile title={chart.title} info={chart.info} finding={finding} missing={hasChoice ? undefined : leftOut(count, sum(bars.counts), [of.one, of.many], 'not measured')} end={!hasChoice && median !== null && chart.name !== 'quality' && `median ${roughly(median, chart.measure)}`} className={className}>
      <Histogram name={name} words={chart} bars={bars} all={all} zones={chart.zones} filters={filters} onFilterUpdate={onFilterUpdate} />
    </Tile>
  );
}

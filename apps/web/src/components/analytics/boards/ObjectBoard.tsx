/** Statistics of the pixels inside each box and polygon: colors, light, sharpness and size. Every chart filters the gallery. */

import { useMemo, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { objectBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { pixels, SIZE_INFO, SIZE_LIMITS, sizeWords } from './annotation/parts';
import { countBelow, countChosen, percentOf, placeOf, sum } from './board-logic';
import { BoardHead, Swatch } from './BoardHead';
import { Histogram, type ChartWords } from './Histogram';
import { ColorTile, type Counted } from './image/ColorTile';
import { OBJECT_CHARTS } from './image/quality-charts';
import { QualityTile } from './image/QualityTile';
import { asColors, OBJECTS } from './image/subject';
import { ToneTile } from './image/ToneTile';
import { MeasureStrip } from './MeasureStrip';
import { AxisWords, Board, Tile } from './Tile';
import { useBoard } from './useBoard';

const SIZE: ChartWords = { title: 'Object size', info: SIZE_INFO, format: pixels, noun: ['object', 'objects'] };

export default function ObjectBoard({ projectId, filters, onFilterUpdate, isActive }: BoardProps) {
  const [counts, setCounts] = useState<Counted>('each');
  const { board, all, isFiltered, isUpdating, error, retry, isRetrying } = useBoard(projectId, filters, isActive, (asked) => objectBoardQuery(projectId, asked, counts === 'pixels'));
  const [inView, everything] = useMemo(() => [board && asColors(board), all && asColors(all)], [board, all]);

  if (error) return <ErrorState title="Could not load the charts" error={error} onRetry={retry} isRetrying={isRetrying} />;
  if (!board || !all || !inView || !everything) return <PanelSkeleton />;
  if (all.check.objects === 0) return <EmptyState title="Nothing is annotated yet">Draw boxes or polygons on the images to see the colors, the light and the sharpness of each object here.</EmptyState>;

  const shared = { filters, onFilterUpdate };
  const isMeasured = all.check.measured > 0;
  const { objects } = board.check;
  const sizes = board.bars.object_size;
  const inChoice = countChosen('object_size', sizes, filters);

  return (
    <div className="@container">
      <BoardHead count={`${isFiltered ? `${objects.toLocaleString()} of ` : ''}${plural(all.check.objects, 'object')} on ${plural(board.total, 'image')}`} isUpdating={isUpdating}>
        {isFiltered && <Swatch className="bg-others">all objects</Swatch>}
        {isMeasured && <Swatch className="chart-zone border border-rule">a problem in an image</Swatch>}
      </BoardHead>
      <MeasureStrip projectId={projectId} check={all.check} isActive={isActive} />
      <Board>
        {isMeasured && (
          <>
            <ColorTile of={OBJECTS} board={inView} all={everything} counts={counts} onCountsChange={setCounts} {...shared} />
            <ToneTile of={OBJECTS} count={objects} board={inView} all={isFiltered ? everything : undefined} {...shared} />
            {OBJECT_CHARTS.map((chart) => (
              <QualityTile key={chart.name} of={OBJECTS} chart={chart} bars={inView.bars[chart.name]} all={everything.bars[chart.name]} className="@min-[560px]:col-span-3" {...shared} />
            ))}
          </>
        )}
        <Tile
          title={SIZE.title}
          info={SIZE.info}
          finding={inChoice !== null ? `${plural(inChoice, 'object')} chosen` : sizes.median === null ? 'No object here' : `${percentOf(countBelow(sizes, SIZE_LIMITS[0]), sum(sizes.counts))} of the objects are small`}
          end={inChoice === null && sizes.median !== null && `median ${pixels(sizes.median)}`}
          className="@min-[560px]:col-span-6 @min-[1080px]:col-span-12"
        >
          <Histogram name="object_size" words={SIZE} bars={sizes} all={all.bars.object_size} limits={SIZE_LIMITS} className="min-h-32" {...shared} />
          <AxisWords words={sizeWords(sizes.edges).map(([value, word]) => [placeOf(sizes.edges, value), word] as const)} />
        </Tile>
      </Board>
    </div>
  );
}

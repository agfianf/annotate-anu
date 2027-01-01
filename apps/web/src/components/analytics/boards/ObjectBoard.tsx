/** Statistics of the pixels inside each box and polygon: size, colors, light and sharpness. Every chart filters the gallery. */

import { useMemo, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { objectBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { OBJECT_PIXELS, SIZE_INFO, SIZE_LIMITS, SIZE_TICKS } from './annotation/parts';
import { countBelow, isChosen, percentOf, sum } from './board-logic';
import { Figures, Legend, Swatch } from './BoardHead';
import { Histogram, type ChartWords } from './Histogram';
import { ColorTile, type Counted } from './image/ColorTile';
import { OBJECT_CHARTS } from './image/quality-charts';
import { QualityTile } from './image/QualityTile';
import { asColors, OBJECTS } from './image/subject';
import { ToneTile } from './image/ToneTile';
import { MeasureStrip } from './MeasureStrip';
import { withUnit } from './range-logic';
import { Board, Missing, Tile } from './Tile';
import { useBoard } from './useBoard';

const SIZE: ChartWords = { title: 'Object size', info: SIZE_INFO, measure: OBJECT_PIXELS, only: SIZE_TICKS, noun: ['object', 'objects'] };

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
  const hasChoice = isChosen('object_size', filters);
  const figures = [
    { name: 'Objects', value: objects.toLocaleString(), of: isFiltered ? `of ${all.check.objects.toLocaleString()}` : undefined },
    { name: 'Boxes', value: board.boxes.toLocaleString() },
    { name: 'Polygons', value: board.polygons.toLocaleString() },
    { name: 'On images', value: board.total.toLocaleString() },
    { name: 'Median size', value: sizes.median === null ? 'none' : withUnit(sizes.median, OBJECT_PIXELS), title: hasChoice ? 'Of all sizes, also those that are not chosen' : undefined },
  ];

  return (
    <Board
      isUpdating={isUpdating}
      top={
        <>
          <Figures figures={figures} />
          <MeasureStrip projectId={projectId} check={all.check} isActive={isActive} />
          <Legend line={isFiltered ? `all ${plural(all.check.objects, 'object')}` : undefined}>{isMeasured && <Swatch className="chart-zone border border-rule">would be a problem in an image</Swatch>}</Legend>
        </>
      }
      groups={[
        {
          name: 'Size',
          content: (
            <Tile
              title={SIZE.title}
              info={SIZE.info}
              finding={hasChoice ? `${plural(objects, 'object')} chosen` : sizes.median === null ? 'No object here' : `${percentOf(countBelow(sizes, SIZE_LIMITS[0]), sum(sizes.counts))} of the objects are small`}
              className="col-span-full"
            >
              <Histogram name="object_size" words={SIZE} bars={sizes} all={all.bars.object_size} limits={SIZE_LIMITS} {...shared} />
            </Tile>
          ),
        },
        {
          name: 'Light and color',
          content: isMeasured ? (
            <>
              <ColorTile of={OBJECTS} count={objects} board={inView} all={everything} counts={counts} onCountsChange={setCounts} {...shared} />
              <ToneTile of={OBJECTS} count={objects} board={inView} all={isFiltered ? everything : undefined} {...shared} />
              {OBJECT_CHARTS.map((chart) => (
                <QualityTile
                  key={chart.name}
                  of={OBJECTS}
                  chart={chart}
                  bars={inView.bars[chart.name]}
                  all={everything.bars[chart.name]}
                  count={objects}
                  className={cn('@min-[560px]:col-span-3', chart.name === 'brightness' ? '@min-[1080px]:col-span-6' : '@min-[1080px]:col-span-4')}
                  {...shared}
                />
              ))}
            </>
          ) : (
            <Missing>None of the objects is measured yet. Start it above to see their colors, light and sharpness.</Missing>
          ),
        },
      ]}
    />
  );
}

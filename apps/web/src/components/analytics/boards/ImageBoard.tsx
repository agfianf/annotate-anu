/** Statistics of the images: what they are as files, their colors, light and quality. Every chart filters the gallery. */

import { useMemo, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { imageBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import type { ImageBoardData } from '@/types/explore-boards';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { annotatedFigure } from './annotated';
import { capital, percentOf } from './board-logic';
import { Figures, Legend, Swatch } from './BoardHead';
import { CheckStrip } from './CheckStrip';
import { FileGroup } from './image/FileGroup';
import { ColorTile, type Counted } from './image/ColorTile';
import { CountTile } from './image/CountTile';
import { chosenImages } from './image/parts';
import { LIGHT_CHARTS, QUALITY_CHARTS, type ImageChart } from './image/quality-charts';
import { QualityTile } from './image/QualityTile';
import { sidesOf } from './image/sides';
import { IMAGES } from './image/subject';
import { ToneTile } from './image/ToneTile';
import { fileMeasure, withUnit } from './range-logic';
import { Board, Missing } from './Tile';
import { useBoard } from './useBoard';

const ISSUES: Record<string, string> = { blur: 'Blurred', low_brightness: 'Too dark', high_brightness: 'Too bright', low_contrast: 'Low contrast', duplicate: 'Near copy' };

const wide = '@min-[560px]:col-span-6';
const side = '@min-[560px]:col-span-3 @min-[1080px]:col-span-6';
const NOT_CHECKED = 'The quality check has measured none of these images yet. Start it above to see these charts.';

export default function ImageBoard({ projectId, filters, onFilterUpdate, isActive }: BoardProps) {
  const [counts, setCounts] = useState<Counted>('each');
  const { board, all, isFiltered, isUpdating, error, retry, isRetrying } = useBoard(projectId, filters, isActive, (asked) => imageBoardQuery(projectId, asked, counts === 'pixels'));
  const { width_min, width_max, height_min, height_max } = filters;
  const sides = useMemo(() => board && sidesOf(board, { width_min, width_max, height_min, height_max }), [board, width_min, width_max, height_min, height_max]);

  if (error) return <ErrorState title="Could not load the charts" error={error} onRetry={retry} isRetrying={isRetrying} />;
  if (!board || !all || !sides) return <PanelSkeleton />;
  if (all.total === 0) return <EmptyState title="No images yet">Add images to the project to see their sizes, colors and sharpness here.</EmptyState>;

  const shared = { filters, onFilterUpdate };
  const isChecked = all.check.measured > 0;
  const quality = (chart: ImageChart, className: string) => (
    <QualityTile key={chart.name} of={IMAGES} chart={chart} bars={board.bars[chart.name]} all={all.bars[chart.name]} count={board.total} className={className} {...shared} />
  );
  const figures = [
    { name: 'Images', value: board.total.toLocaleString(), of: isFiltered ? `of ${all.total.toLocaleString()}` : undefined },
    { name: 'Width', ...sides.width },
    { name: 'Height', ...sides.height },
    { name: 'Files together', value: withUnit(board.total_bytes, fileMeasure(board.total_bytes)), title: 'The size of all files' },
    annotatedFigure(board, filters),
  ];

  return (
    <Board
      isUpdating={isUpdating}
      top={
        <>
          <Figures figures={figures} />
          <CheckStrip projectId={projectId} check={all.check} isActive={isActive} />
          <Legend line={isFiltered ? `all ${plural(all.total, 'image')}` : undefined}>{isChecked && <Swatch className="chart-zone border border-rule">counts as a problem</Swatch>}</Legend>
        </>
      }
      groups={[
        { name: 'Basic information', content: <FileGroup board={board} all={all} isFiltered={isFiltered} {...shared} /> },
        {
          name: 'Light and color',
          content: isChecked ? (
            <>
              <ColorTile of={IMAGES} count={board.total} board={board} all={all} counts={counts} onCountsChange={setCounts} {...shared} />
              <ToneTile of={IMAGES} count={board.total} board={board} all={isFiltered ? all : undefined} {...shared} />
              {LIGHT_CHARTS.map((chart) => quality(chart, chart.name === 'colorfulness' ? wide : side))}
            </>
          ) : (
            <Missing>{NOT_CHECKED}</Missing>
          ),
        },
        {
          name: 'Quality',
          content: isChecked ? (
            <>
              {QUALITY_CHARTS.map((chart) => quality(chart, side))}
              <Problems board={board} all={all} {...shared} />
            </>
          ) : (
            <Missing>{NOT_CHECKED}</Missing>
          ),
        },
        {
          name: 'Tags',
          content:
            all.tags.length > 0 ? (
              <CountTile title="Tags" items={board.tags} all={all.tags} finding={(most, images) => (filters.tag_ids?.length ? chosenImages(board) : most ? `${capital(most)} is on ${percentOf(images, board.total)} of the images` : 'No image has a tag')} chosen={filters.tag_ids} onChoose={(tag_ids) => onFilterUpdate({ tag_ids })} className="col-span-full" />
            ) : (
              <Missing>No image has a tag yet. Select images in the gallery to give them one.</Missing>
            ),
        },
      ]}
    />
  );
}

const Problems = ({ board, all, filters, onFilterUpdate }: { board: ImageBoardData; all: ImageBoardData } & Pick<BoardProps, 'filters' | 'onFilterUpdate'>) => (
  <CountTile
    title="Problems"
    info="What the quality check found. One image can have several."
    items={board.issues}
    all={all.issues}
    name={(issue) => ISSUES[issue] ?? issue.replace(/_/g, ' ')}
    finding={(most) => (filters.issues?.length ? chosenImages(board) : most ? `Most common: ${most.toLowerCase()}` : 'No image has a problem')}
    chosen={filters.issues}
    onChoose={(issues) => onFilterUpdate({ issues })}
    className={side}
  />
);

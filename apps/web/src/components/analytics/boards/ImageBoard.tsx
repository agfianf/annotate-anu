/** Statistics of the images: their colors, light, sharpness, sizes and problems. Every chart filters the gallery. */

import { useState } from 'react';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { imageBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import type { ImageBars } from '@/types/explore-boards';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { capital, chosenBars, percentOf, placeOf, sum } from './board-logic';
import { BoardHead, Swatch } from './BoardHead';
import { CheckStrip } from './CheckStrip';
import { Histogram, type ChartWords } from './Histogram';
import { ColorTile, type Counted } from './image/ColorTile';
import { CountTile } from './image/CountTile';
import { chosenImages, score } from './image/parts';
import { QUALITY_CHARTS } from './image/quality-charts';
import { SizeTile } from './image/SizeTile';
import { ToneTile } from './image/ToneTile';
import { AxisWords, Board, Tile } from './Tile';
import { useBoard } from './useBoard';

/** As the file size filter writes it. */
function fileSize(bytes: number): string {
  const [by, unit] = bytes < 1024 ** 2 ? [1024, 'KB'] : [1024 ** 2, 'MB'];
  return `${(bytes / by).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}

const ASPECT: ChartWords = { title: 'Aspect ratio', info: 'Width divided by height. In the middle are square images.', format: score };
const FILE_SIZE: ChartWords = { title: 'File size', format: fileSize };

const ISSUES: Record<string, string> = { blur: 'Blurred', low_brightness: 'Too dark', high_brightness: 'Too bright', low_contrast: 'Low contrast', duplicate: 'Near copy' };

const side = '@min-[560px]:col-span-3';

export default function ImageBoard({ projectId, filters, onFilterUpdate, isActive }: BoardProps) {
  const [counts, setCounts] = useState<Counted>('images');
  const { board, all, isFiltered, isUpdating, error, retry, isRetrying } = useBoard(projectId, filters, isActive, (asked) => imageBoardQuery(projectId, asked, counts === 'pixels'));

  if (error) return <ErrorState title="Could not load the charts" error={error} onRetry={retry} isRetrying={isRetrying} />;
  if (!board || !all) return <PanelSkeleton />;
  if (all.total === 0) return <EmptyState title="No images yet">Add images to the project to see their colors, sharpness and sizes here.</EmptyState>;

  const shared = { filters, onFilterUpdate };
  const isChecked = all.check.measured > 0;
  const { bars } = board;
  const sized = sum(bars.aspect_ratio.counts);
  const hasTags = all.tags.length > 0;
  const isChosen = (name: ImageBars) => chosenBars(name, bars[name].edges, filters) !== null;
  const medianOf = (name: ImageBars, format: (value: number) => string) => !isChosen(name) && bars[name].median !== null && `median ${format(bars[name].median)}`;

  return (
    <div className="@container">
      <BoardHead count={isFiltered ? `${board.total.toLocaleString()} of ${plural(all.total, 'image')}` : plural(all.total, 'image')} isUpdating={isUpdating}>
        {isFiltered && <Swatch className="bg-others">all images</Swatch>}
        {isChecked && <Swatch className="chart-zone border border-rule">a problem</Swatch>}
      </BoardHead>
      <CheckStrip projectId={projectId} check={all.check} isActive={isActive} />
      <Board>
        {isChecked && (
          <>
            <ColorTile board={board} all={all} counts={counts} onCountsChange={setCounts} {...shared} />
            <ToneTile board={board} all={isFiltered ? all : undefined} {...shared} />
            {QUALITY_CHARTS.map(({ name, words, zones, finding, ...chart }) => (
              <Tile key={name} title={chart.title} info={chart.info} finding={isChosen(name) ? chosenImages(board) : bars[name].median === null ? (board.total === 0 ? 'No images' : 'Not measured yet') : finding(bars[name])} end={medianOf(name, chart.format)} className={side}>
                <Histogram name={name} words={chart} bars={bars[name]} all={all.bars[name]} zones={zones} className="min-h-32" {...shared} />
                <AxisWords words={words.map(([value, word]) => [placeOf(bars[name].edges, value), word] as const)} />
              </Tile>
            ))}
          </>
        )}
        <SizeTile board={board} all={all} isFiltered={isFiltered} className={side} {...shared} />
        <Tile
          title={ASPECT.title}
          info={ASPECT.info}
          finding={isChosen('aspect_ratio') ? chosenImages(board) : sized === 0 ? 'No image has a known size' : `${percentOf(board.landscape, sized)} are wider than tall`}
          end={medianOf('aspect_ratio', score)}
          className={side}
        >
          <Histogram name="aspect_ratio" words={ASPECT} bars={bars.aspect_ratio} all={all.bars.aspect_ratio} className="min-h-32" {...shared} />
          <AxisWords words={[[0, 'tall'], [0.5, 'square'], [1, 'wide']]} />
        </Tile>
        <Tile
          title={FILE_SIZE.title}
          finding={isChosen('file_size') ? chosenImages(board) : bars.file_size.median === null ? 'No images' : `Half of the images are larger than ${fileSize(bars.file_size.median)}`}
          className={`@min-[560px]:col-span-6 ${isChecked && hasTags ? '@min-[1080px]:col-span-4' : isChecked || hasTags ? '@min-[1080px]:col-span-8' : '@min-[1080px]:col-span-6'}`}
        >
          <Histogram name="file_size" words={FILE_SIZE} bars={bars.file_size} all={all.bars.file_size} className="min-h-32" {...shared} />
          <AxisWords words={[[0, '0'], [0.5, fileSize((bars.file_size.edges.at(-1) ?? 0) / 2)], [1, `${fileSize(bars.file_size.edges.at(-1) ?? 0)} or more`]]} />
        </Tile>
        {isChecked && (
          <CountTile title="Problems" info="What the quality check found. One image can have several." items={board.issues} all={all.issues} name={(issue) => ISSUES[issue] ?? issue.replace(/_/g, ' ')} finding={(most) => (filters.issues?.length ? chosenImages(board) : most ? `Most common: ${most.toLowerCase()}` : 'No image has a problem')} chosen={filters.issues} onChoose={(issues) => onFilterUpdate({ issues })} className={hasTags ? `${side} @min-[1080px]:col-span-4` : '@min-[560px]:col-span-6 @min-[1080px]:col-span-4'} />
        )}
        {hasTags && (
          <CountTile title="Tags" items={board.tags} all={all.tags} finding={(most, images) => (filters.tag_ids?.length ? chosenImages(board) : most ? `${capital(most)} is on ${percentOf(images, board.total)} of the images` : 'No image has a tag')} chosen={filters.tag_ids} onChoose={(tag_ids) => onFilterUpdate({ tag_ids })} className={isChecked ? `${side} @min-[1080px]:col-span-4` : '@min-[560px]:col-span-6 @min-[1080px]:col-span-4'} />
        )}
      </Board>
    </div>
  );
}

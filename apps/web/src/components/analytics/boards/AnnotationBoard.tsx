/** Statistics of the boxes and polygons: where they are, how large, of which shape and label. Every chart filters the gallery. */

import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { annotationBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { AmountTile } from './annotation/AmountTile';
import { ExtentTile } from './annotation/ExtentTile';
import { LabelSizeTile } from './annotation/LabelSizeTile';
import { LabelTile } from './annotation/LabelTile';
import { ObjectTile } from './annotation/ObjectTile';
import { KINDS, type Kind } from './annotation/parts';
import { PlaceTile } from './annotation/PlaceTile';
import { TogetherTile } from './annotation/TogetherTile';
import { BoardHead, Swatch } from './BoardHead';
import { Board } from './Tile';
import { useBoard } from './useBoard';

const half = '@min-[560px]:col-span-3';
const third = '@min-[1080px]:col-span-4';

export default function AnnotationBoard({ projectId, filters, onFilterUpdate, isActive }: BoardProps) {
  const { board, all, isFiltered, isUpdating, error, retry, isRetrying } = useBoard(projectId, filters, isActive, (asked) => annotationBoardQuery(projectId, asked));

  if (error) return <ErrorState title="Could not load the charts" error={error} onRetry={retry} isRetrying={isRetrying} />;
  if (!board || !all) return <PanelSkeleton />;
  if (all.boxes + all.polygons === 0) return <EmptyState title="Nothing is annotated yet">Draw boxes or polygons on the images to see here where they are, how large they are and how the labels are spread.</EmptyState>;

  const shared = { board, all, filters, onFilterUpdate };
  // A project with boxes alone has no use for empty charts of polygons
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => all[kind === 'box' ? 'boxes' : 'polygons'] > 0);
  const hasBoth = kinds.length === 2;
  const hasLabels = all.labels.length > 0;
  const isTogether = all.together.labels.length > 1;

  return (
    <div className="@container">
      <BoardHead
        count={`${isFiltered ? `${board.total.toLocaleString()} of ` : ''}${plural(all.total, 'image')}, ${kinds.map((kind) => plural(board[kind === 'box' ? 'boxes' : 'polygons'], ...KINDS[kind].noun)).join(', ')}`}
        isUpdating={isUpdating}
      >
        {kinds.map((kind) => (
          <Swatch key={kind} color={KINDS[kind].color}>{KINDS[kind].noun[1]}</Swatch>
        ))}
        {isFiltered && <Swatch className="bg-others">all images</Swatch>}
      </BoardHead>
      <Board>
        {kinds.map((kind) => (
          <PlaceTile key={kind} kind={kind} className={cn(hasBoth || hasLabels ? half : '@min-[560px]:col-span-6', third)} {...shared} />
        ))}
        {hasLabels && <LabelTile className={cn(hasBoth ? '@min-[560px]:col-span-6' : half, third)} {...shared} />}
        {hasBoth && kinds.map((kind) => <ObjectTile key={kind} name={`${kind}_size`} className={cn(half, third)} height="min-h-44" {...shared} />)}
        {hasLabels && <LabelSizeTile className={cn('@min-[560px]:col-span-6', third)} {...shared} />}
        {hasBoth ? (
          <>
            <AmountTile className={half} {...shared} />
            <ObjectTile name="box_ratio" className={half} {...shared} />
            <ObjectTile name="polygon_points" className={half} {...shared} />
            <ObjectTile name="polygon_fill" className={half} {...shared} />
          </>
        ) : kinds[0] === 'box' ? (
          <>
            <ObjectTile name="box_size" className={cn(half, third)} {...shared} />
            <AmountTile className={cn(half, third)} {...shared} />
            <ObjectTile name="box_ratio" className={cn('@min-[560px]:col-span-6', third)} {...shared} />
          </>
        ) : (
          <>
            <ObjectTile name="polygon_size" className={half} {...shared} />
            <AmountTile className={half} {...shared} />
            <ObjectTile name="polygon_points" className={half} {...shared} />
            <ObjectTile name="polygon_fill" className={half} {...shared} />
          </>
        )}
        {kinds.includes('box') && <ExtentTile className={cn('@min-[560px]:col-span-6', isTogether ? '@min-[1080px]:col-span-5' : '@min-[1080px]:col-span-12')} {...shared} />}
        {isTogether && <TogetherTile className={cn('@min-[560px]:col-span-6', kinds.includes('box') ? '@min-[1080px]:col-span-7' : '@min-[1080px]:col-span-12')} {...shared} />}
      </Board>
    </div>
  );
}

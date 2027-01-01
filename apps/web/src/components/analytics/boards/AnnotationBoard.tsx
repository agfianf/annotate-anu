/** Statistics of the boxes and polygons: on which images, of which label, where, how large and of which shape. Every chart filters the gallery. */

import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { annotationBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { annotatedInView } from './annotated';
import { AmountTile } from './annotation/AmountTile';
import { AnnotatedTile } from './annotation/AnnotatedTile';
import { ExtentTile } from './annotation/ExtentTile';
import { LabelSizeTile } from './annotation/LabelSizeTile';
import { LabelTile } from './annotation/LabelTile';
import { ObjectTile } from './annotation/ObjectTile';
import { KINDS, type Kind } from './annotation/parts';
import { PlaceTile } from './annotation/PlaceTile';
import { TogetherTile } from './annotation/TogetherTile';
import { Figures, Legend, Swatch } from './BoardHead';
import { Board, Missing } from './Tile';
import { useBoard } from './useBoard';

const half = '@min-[560px]:col-span-3 @min-[1080px]:col-span-6';
const third = '@min-[560px]:col-span-3 @min-[1080px]:col-span-4';
const wide = '@min-[560px]:col-span-6';

export default function AnnotationBoard({ projectId, filters, onFilterUpdate, isActive }: BoardProps) {
  const { board, all, isFiltered, isUpdating, error, retry, isRetrying } = useBoard(projectId, filters, isActive, (asked) => annotationBoardQuery(projectId, asked));

  if (error) return <ErrorState title="Could not load the charts" error={error} onRetry={retry} isRetrying={isRetrying} />;
  if (!board || !all) return <PanelSkeleton />;
  if (all.boxes + all.polygons === 0) return <EmptyState title="Nothing is annotated yet">Draw boxes or polygons on the images to see here where they are, how large they are and how the labels are spread.</EmptyState>;

  const shared = { board, all, filters, onFilterUpdate };
  // A project with boxes alone has no use for empty charts of polygons
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => all[kind === 'box' ? 'boxes' : 'polygons'] > 0);
  const hasBoth = kinds.length === 2;
  const hasBoxes = kinds.includes('box');
  const isTogether = all.together.labels.length > 1;
  const { yes, no } = annotatedInView(board, filters);
  const { median } = board.bars.object_count;
  const figures = [
    { name: 'With annotations', value: yes.toLocaleString(), of: plural(yes, 'image').replace(/^\S+ /, '') },
    { name: 'Without', value: no.toLocaleString(), of: plural(no, 'image').replace(/^\S+ /, '') },
    { name: 'Boxes', value: board.boxes.toLocaleString(), of: isFiltered ? `of ${all.boxes.toLocaleString()}` : undefined },
    { name: 'Polygons', value: board.polygons.toLocaleString(), of: isFiltered ? `of ${all.polygons.toLocaleString()}` : undefined },
    { name: 'Labels in use', value: board.labels.filter((label) => label.boxes + label.polygons > 0).length.toLocaleString(), of: isFiltered ? `of ${all.labels.length.toLocaleString()}` : undefined },
    { name: 'Median per image', value: median === null ? 'none' : median.toLocaleString(), title: 'Boxes and polygons in the image in the middle, when all stand in a row by their number' },
  ];

  return (
    <Board
      isUpdating={isUpdating}
      top={
        <>
          <Figures figures={figures} />
          <Legend line={isFiltered ? `all ${plural(all.total, 'image')}` : undefined}>
            {kinds.map((kind) => (
              <Swatch key={kind} color={KINDS[kind].color}>{KINDS[kind].noun[1]}</Swatch>
            ))}
          </Legend>
        </>
      }
      groups={[
        {
          name: 'Images',
          content: (
            <>
              <AnnotatedTile className={half} {...shared} />
              <AmountTile className={half} {...shared} />
            </>
          ),
        },
        {
          name: 'Labels',
          content:
            all.labels.length > 0 ? (
              <>
                <LabelTile className={half} {...shared} />
                <LabelSizeTile className={half} {...shared} />
                {isTogether && <TogetherTile className="col-span-full" {...shared} />}
              </>
            ) : (
              <Missing>No object has a label yet.</Missing>
            ),
        },
        {
          name: 'Position',
          content: (
            <>
              {kinds.map((kind) => (
                <PlaceTile key={kind} kind={kind} className={hasBoth ? third : hasBoxes ? half : 'col-span-full'} {...shared} />
              ))}
              {hasBoxes && <ExtentTile className={hasBoth ? cn(wide, '@min-[1080px]:col-span-4') : half} {...shared} />}
            </>
          ),
        },
        {
          name: 'Size and shape',
          content: (
            <>
              {kinds.map((kind) => (
                <ObjectTile key={kind} name={`${kind}_size`} className={half} {...shared} />
              ))}
              {hasBoxes && <ObjectTile name="box_ratio" className={hasBoth ? cn(wide, '@min-[1080px]:col-span-4') : half} {...shared} />}
              {kinds.includes('polygon') && (
                <>
                  <ObjectTile name="polygon_points" className={hasBoth ? third : half} {...shared} />
                  <ObjectTile name="polygon_fill" className={hasBoth ? third : wide} {...shared} />
                </>
              )}
            </>
          ),
        },
      ]}
    />
  );
}

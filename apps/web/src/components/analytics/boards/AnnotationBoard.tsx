/** Statistics of the boxes and polygons: where they are, how large, of which shape and label. Every chart filters the gallery. */

import { useMemo } from 'react';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { annotationBoardQuery } from '@/lib/board-queries';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AnnotationBoardData, Bars, ObjectBars } from '@/types/explore-boards';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { barsFilter, capital, chosenBars, countBelow, countChosen, heatFinding, noRange, percentOf, pick, placeOf, regionArea, regionFilter, sum, type Area } from './board-logic';
import { BoardHead, Swatch } from './BoardHead';
import { Heatmap } from './Heatmap';
import { Histogram, type ChartWords } from './Histogram';
import { Lengths, Rows } from './Rows';
import { AxisWords, Board, Tile } from './Tile';
import { useBoard } from './useBoard';

const BOX = 'var(--chart-box)';
const POLYGON = 'var(--chart-polygon)';
const KINDS = {
  box: { color: BOX, noun: ['box', 'boxes'] as [string, string] },
  polygon: { color: POLYGON, noun: ['polygon', 'polygons'] as [string, string] },
};
type Kind = keyof typeof KINDS;

const pixels = (value: number) => `${Math.round(value).toLocaleString()} px`;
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

const OBJECTS: ChartWords = { title: 'Objects in an image', info: 'Boxes and polygons together. It counts all of them, whatever the other filters ask of one.', format: (count) => count.toLocaleString() };

const half = '@min-[560px]:col-span-3';
const third = '@min-[1080px]:col-span-4';

export default function AnnotationBoard({ projectId, filters, onFilterUpdate, isActive }: BoardProps) {
  const { board, all, isFiltered, isUpdating, error, retry, isRetrying } = useBoard(projectId, filters, isActive, (asked) => annotationBoardQuery(projectId, asked));

  if (error) return <ErrorState title="Could not load the charts" error={error} onRetry={retry} isRetrying={isRetrying} />;
  if (!board || !all) return <PanelSkeleton />;
  if (all.boxes + all.polygons === 0) return <EmptyState title="Nothing is annotated yet">Draw boxes or polygons on the images to see here where they are, how large they are and how the labels are spread.</EmptyState>;

  const shared = { filters, onFilterUpdate };
  // A project with boxes alone has no use for empty charts of polygons
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => all[kind === 'box' ? 'boxes' : 'polygons'] > 0);
  const hasBoth = kinds.length === 2;
  const hasLabels = all.labels.length > 0;
  const isTogether = all.together.labels.length > 1;
  const empty = board.bars.object_count.counts[0];
  const byObjects = countChosen('object_count', board.bars.object_count, filters);

  const tileOf = (name: ObjectBars, className: string, height = 'min-h-36') => {
    const { words, finding, ...chart } = CHARTS[name];
    const { color, noun } = KINDS[name.startsWith('box') ? 'box' : 'polygon'];
    const bars = board.bars[name];
    const inChoice = countChosen(name, bars, filters);
    return (
      <Tile key={name} title={chart.title} info={chart.info} finding={inChoice === null ? finding(bars) : `${plural(inChoice, ...noun)} chosen`} end={inChoice === null && bars.median !== null && `median ${chart.format(bars.median)}`} className={className}>
        <Histogram name={name} words={{ ...chart, noun }} bars={bars} all={all.bars[name]} color={color} limits={name.endsWith('_size') ? SIZE_LIMITS : undefined} isWhole={name === 'polygon_points'} className={height} {...shared} />
        <AxisWords words={words(bars.edges).map(([value, word]) => [placeOf(bars.edges, value), word] as const)} />
      </Tile>
    );
  };
  const objects = (className: string) => (
    <Tile key="objects" title={OBJECTS.title} info={OBJECTS.info} finding={byObjects !== null ? `${plural(byObjects, 'image')} chosen` : empty === 0 ? 'Every image has an object' : `${plural(empty, 'image')} ${empty === 1 ? 'has' : 'have'} no object`} end={byObjects === null && board.bars.object_count.median !== null && `median ${board.bars.object_count.median}`} className={className}>
      <Histogram name="object_count" words={OBJECTS} bars={board.bars.object_count} all={all.bars.object_count} isWhole className="min-h-36" {...shared} />
      <AxisWords words={[[0, '0'], [10.5 / 31, '10'], [20.5 / 31, '20'], [1, '30+']]} />
    </Tile>
  );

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
          <PlaceTile key={kind} kind={kind} board={board} className={cn(hasBoth || hasLabels ? half : '@min-[560px]:col-span-6', third)} {...shared} />
        ))}
        {hasLabels && <LabelTile board={board} all={all} className={cn(hasBoth ? '@min-[560px]:col-span-6' : half, third)} {...shared} />}
        {hasBoth && kinds.map((kind) => tileOf(`${kind}_size`, cn(half, third), 'min-h-44'))}
        {hasLabels && <LabelSizeTile board={board} all={all} className={cn('@min-[560px]:col-span-6', third)} {...shared} />}
        {hasBoth ? (
          <>
            {objects(half)}
            {tileOf('box_ratio', half)}
            {tileOf('polygon_points', half)}
            {tileOf('polygon_fill', half)}
          </>
        ) : kinds[0] === 'box' ? (
          <>
            {tileOf('box_size', cn(half, third))}
            {objects(cn(half, third))}
            {tileOf('box_ratio', cn('@min-[560px]:col-span-6', third))}
          </>
        ) : (
          <>
            {tileOf('polygon_size', half)}
            {objects(half)}
            {tileOf('polygon_points', half)}
            {tileOf('polygon_fill', half)}
          </>
        )}
        {kinds.includes('box') && <ExtentTile board={board} className={cn('@min-[560px]:col-span-6', isTogether ? '@min-[1080px]:col-span-5' : '@min-[1080px]:col-span-12')} {...shared} />}
        {isTogether && <TogetherTile board={board} className={cn('@min-[560px]:col-span-6', kinds.includes('box') ? '@min-[1080px]:col-span-7' : '@min-[1080px]:col-span-12')} {...shared} />}
      </Board>
    </div>
  );
}

interface PartProps {
  board: AnnotationBoardData;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
  className: string;
}

/** How many boxes or polygons lie over each part of the images. */
function PlaceTile({ kind, board, filters, onFilterUpdate, className }: PartProps & { kind: Kind }) {
  const { color, noun } = KINDS[kind];
  const heat = board[`${kind}_heat`];
  const field = `${kind}_region` as const;
  const title = `Where the ${noun[1]} are`;
  return (
    <Tile title={title} info={`All images are laid over each other. The stronger the color, the more ${noun[1]} cover this place. Drag over an area to see the images with a ${noun[0]} in it.`} finding={filters[field] ? `${plural(board.total, 'image')} with a ${noun[0]} here` : heatFinding(heat)} className={className}>
      <Heatmap
        label={title}
        columns={heat.columns}
        rows={heat.rows}
        cells={heat.cells}
        color={color}
        className="min-h-60 flex-1"
        chosen={regionArea(filters[field])}
        describe={({ left, top, right, bottom }) =>
          left === right && top === bottom
            ? `${plural(heat.cells[top * heat.columns + left], ...noun)} here`
            : `Images with a ${noun[0]} in this area, ${percentOf(left, heat.columns)} to ${percentOf(right + 1, heat.columns)} from the left and ${percentOf(top, heat.rows)} to ${percentOf(bottom + 1, heat.rows)} from the top`
        }
        onChoose={(area) => onFilterUpdate({ [field]: area ? regionFilter(area) : undefined })}
      />
      <p className="mt-2 flex justify-between text-xs text-gray-600">
        <span>Drag over an area</span>
        <span className="type-figure">0 to {Math.max(...heat.cells).toLocaleString()}</span>
      </p>
    </Tile>
  );
}

/** What is chosen, by id alone: a label can carry a range of confidence too. */
const chosenLabels = (filters: ImageFilterContract) => filters.labels?.map((label) => label.split(':')[0]) ?? [];

/** A label that stays keeps its range of confidence. */
function pickLabel(filters: ImageFilterContract, id: string, isAdding: boolean): string[] {
  return pick(chosenLabels(filters), id, isAdding).map((label) => filters.labels?.find((given) => given.split(':')[0] === label) ?? label);
}

type LabelProps = PartProps & { all: AnnotationBoardData };

function LabelTile({ board, all, filters, onFilterUpdate, className }: LabelProps) {
  const known = new Map(board.labels.map((label) => [label.id, label]));
  const total = sum(board.labels.map((label) => label.boxes + label.polygons));
  const most = board.labels[0];
  const longest = Math.max(...all.labels.map((label) => label.boxes + label.polygons));
  return (
    <Tile title="Labels" info="Boxes and polygons of each label. With Ctrl or Shift you choose several." finding={most ? `${capital(most.name)} is ${percentOf(most.boxes + most.polygons, total)} of the objects` : 'No objects in these images'} className={className}>
      <Rows
        noun="labels"
        chosen={chosenLabels(filters)}
        onPick={(id, isAdding) => onFilterUpdate({ labels: pickLabel(filters, id, isAdding) })}
        rows={all.labels.map((label) => {
          const { boxes = 0, polygons = 0, images = 0 } = known.get(label.id) ?? {};
          return {
            id: label.id,
            name: label.name,
            color: label.color,
            title: `${label.name}: ${plural(boxes, 'box', 'boxes')} and ${plural(polygons, 'polygon')} in ${plural(images, 'image')}`,
            value: (boxes + polygons).toLocaleString(),
            content: <Lengths parts={[{ count: boxes, color: BOX }, { count: polygons, color: POLYGON }]} all={label.boxes + label.polygons} most={longest} />,
          };
        })}
      />
    </Tile>
  );
}

/** With fewer, the smallest label would often be one that was drawn once. */
const ENOUGH = 5;

/** Of each label the sizes that the middle half and the middle 80 of 100 objects have. */
function LabelSizeTile({ board, all, filters, onFilterUpdate, className }: LabelProps) {
  const { edges } = board.bars.box_size;
  const known = new Map(board.labels.map((label) => [label.id, label]));
  const bySize = board.labels.filter((label) => label.sizes && label.boxes + label.polygons >= ENOUGH).sort((one, other) => one.sizes![2] - other.sizes![2]);
  const at = (size: number) => 100 * placeOf(edges, size);
  return (
    <Tile
      title="Size by label"
      info="The line across is the median, the bar the middle half of the objects, the thin line 80 of 100."
      finding={bySize.length > 1 ? `${capital(bySize[0].name)} is the smallest, ${bySize.at(-1)!.name} the largest` : 'How large each label is'}
      end="median, px"
      className={className}
    >
      <Rows
        noun="labels"
        chosen={chosenLabels(filters)}
        onPick={(id, isAdding) => onFilterUpdate({ labels: pickLabel(filters, id, isAdding) })}
        rows={all.labels.map((label) => {
          const sizes = known.get(label.id)?.sizes;
          return {
            id: label.id,
            name: label.name,
            color: label.color,
            title: sizes ? `${label.name}: half are between ${pixels(sizes[1])} and ${pixels(sizes[3])}, the median is ${pixels(sizes[2])}` : `${label.name}: none in these images`,
            value: sizes ? Math.round(sizes[2]).toLocaleString() : '',
            content: sizes && (
              <>
                <span className="absolute top-1 h-0.5 bg-gray-500" style={{ left: `${at(sizes[0])}%`, width: `${at(sizes[4]) - at(sizes[0])}%` }} />
                <span className="absolute inset-y-0 min-w-0.5 bg-brand-500" style={{ left: `${at(sizes[1])}%`, width: `${at(sizes[3]) - at(sizes[1])}%` }} />
                <span className="absolute -inset-y-0.5 -ml-px w-0.5 bg-(--chart-mark)" style={{ left: `${at(sizes[2])}%` }} />
              </>
            ),
          };
        })}
      />
    </Tile>
  );
}

/** Width against height of the boxes, as parts of the image. */
function ExtentTile({ board, filters, onFilterUpdate, className }: PartProps) {
  const { extent, extent_edges: edges, extent_highs: highs } = board;
  const count = highs.length;
  const cells = useMemo(() => {
    const found = Array<number>(count * count).fill(0);
    for (const [width, height, boxes] of extent) found[(count - 1 - height) * count + width] = boxes;
    return found;
  }, [extent, count]);
  const scale = { edges, highs };
  const [width, height] = (['box_width', 'box_height'] as const).map((name) => chosenBars(name, edges, filters));
  const chosen: Area | null =
    width || height ? { left: width?.[0] ?? 0, right: width?.[1] ?? count - 1, top: count - 1 - (height?.[1] ?? count - 1), bottom: count - 1 - (height?.[0] ?? 0) } : null;
  const total = sum(cells);
  const inArea = ({ left, right, top, bottom }: Area) => sum(cells.filter((_, cell) => cell % count >= left && cell % count <= right && Math.floor(cell / count) >= top && Math.floor(cell / count) <= bottom));
  // The cells below a fifth of the image on both sides
  const small = sum(extent.map(([w, h, boxes]) => (edges[w + 1] <= 0.2 && edges[h + 1] <= 0.2 ? boxes : 0)));

  return (
    <Tile title="Box width and height" info="As parts of the image. In the lower left corner are small boxes, in the upper right corner those that fill the image." finding={chosen ? `${plural(inArea(chosen), 'box', 'boxes')} chosen` : total === 0 ? 'None in these images' : `${percentOf(small, total)} are below 20% both ways`} className={className}>
      <div className="mx-auto grid w-full max-w-xl grid-cols-[1rem_minmax(0,1fr)] gap-1.5">
        <span aria-hidden="true" className="type-figure rotate-180 text-center text-gray-600 [writing-mode:vertical-rl]">height</span>
        <Heatmap
          label="Box width and height"
          columns={count}
          rows={count}
          cells={cells}
          color={BOX}
          hasGaps
          className="aspect-4/3"
          isLogarithmic
          chosen={chosen}
          describe={(area) => {
            const { left, right, top, bottom } = area;
            const part = (edge: number) => Math.round(100 * edge);
            return `Width ${part(edges[left])} to ${part(edges[right + 1])}%, height ${part(edges[count - 1 - bottom])} to ${part(edges[count - top])}% of the image: ${plural(inArea(area), 'box', 'boxes')}`;
          }}
          onChoose={(area) =>
            onFilterUpdate(
              area
                ? { ...barsFilter('box_width', scale, area.left, area.right), ...barsFilter('box_height', scale, count - 1 - area.bottom, count - 1 - area.top) }
                : { ...noRange('box_width'), ...noRange('box_height') }
            )
          }
        />
        <span />
        <span aria-hidden="true" className="type-figure text-center text-gray-600">width, as a part of the image</span>
      </div>
    </Tile>
  );
}

/** How many images have both of two labels. */
function TogetherTile({ board, filters, onFilterUpdate, className }: PartProps) {
  const known = new Map(board.labels.map((label) => [label.id, label.name]));
  const { pairs } = board.together;
  const names = board.together.labels.map((id) => ({ id, name: known.get(id) ?? '' }));
  const counts = new Map(pairs.map(([one, other, images]) => [`${one},${other}`, images]));
  const most = pairs.reduce<(typeof pairs)[number] | undefined>((best, pair) => (pair[2] > (best?.[2] ?? 0) ? pair : best), undefined);
  const chosen = [...(filters.labels_together ?? [])].sort().join();
  return (
    <Tile title="Labels together" info="Images that have both labels, for the ten most common labels." finding={most ? `${capital(names[most[0]].name)} and ${names[most[1]].name} are together most often` : 'No two of these labels are together'} className={className}>
      <div className="grid items-center gap-px" style={{ gridTemplateColumns: `minmax(4rem, 7rem) repeat(${Math.max(names.length - 1, 1)}, minmax(0, 1fr))` }}>
        {names.map((row, y) => (
          <div key={row.id} className="contents">
            <span className="truncate pr-2 text-xs text-gray-900">{row.name}</span>
            {names.slice(0, -1).map((column, x) => {
              if (x > y) return <span key={column.id} />;
              if (x === y) return <span key={column.id} aria-hidden="true" className="self-end truncate pl-0.5 text-xs text-gray-600">{column.name}</span>;
              const images = counts.get(`${x},${y}`) ?? 0;
              const isOn = chosen === [row.id, column.id].sort().join();
              const say = `${capital(column.name)} with ${row.name}: ${plural(images, 'image')}`;
              const strength = images === 0 ? 0 : Math.round(8 + 92 * (images / (most?.[2] ?? 1)) ** 0.8);
              return (
                <button
                  key={column.id}
                  type="button"
                  aria-pressed={isOn}
                  aria-label={say}
                  title={say}
                  onClick={() => onFilterUpdate({ labels_together: isOn ? undefined : [column.id, row.id] })}
                  className={cn('type-figure h-8 w-full overflow-hidden focus-visible:-outline-offset-2', strength > 55 ? 'text-white' : 'text-gray-900', isOn && 'outline-2 -outline-offset-2 outline-(--chart-mark)')}
                  style={{ background: `color-mix(in srgb, var(--color-brand-500) ${strength}%, var(--band))` }}
                >
                  {images > 0 && <span className="hidden @min-[560px]:inline">{images.toLocaleString(undefined, { notation: 'compact' })}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </Tile>
  );
}

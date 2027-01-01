/** Statistics of the images: their colors, light, sharpness, sizes and problems. Every chart filters the gallery. */

import { useMemo, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { imageBoardQuery } from '@/lib/board-queries';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import type { Bars, ImageBars, ImageBoardData } from '@/types/explore-boards';
import { PanelSkeleton } from '../PanelSkeleton';
import type { BoardProps } from '../panelRegistry';
import { capital, chosenBars, countBelow, countFrom, edgesOf, onAxis, percentOf, pick, pixelAxis, pixelRange, placeOf, sum, type Area, type Axis } from './board-logic';
import { BoardHead, Swatch } from './BoardHead';
import { CheckStrip } from './CheckStrip';
import { BarsOf, Histogram, type ChartWords } from './Histogram';
import { usePointedImage } from './pointed-image-context';
import { Lengths, Rows } from './Rows';
import { Ring, Scatter } from './Scatter';
import { AxisWords, Board, Switch, Tile } from './Tile';
import { useBoard } from './useBoard';

const score = (value: number) => value.toFixed(2);
/** Of a chart with its own filter set, which draws the images outside of it too. */
const chosenImages = (board: ImageBoardData) => `${plural(board.total, 'image')} chosen`;
const whole = (value: number) => Math.round(value).toLocaleString();

/** As the file size filter writes it. */
function fileSize(bytes: number): string {
  const [by, unit] = bytes < 1024 ** 2 ? [1024, 'KB'] : [1024 ** 2, 'MB'];
  return `${(bytes / by).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}

interface ImageChart extends ChartWords {
  name: ImageBars;
  words: [number, string][];
  zones?: [number, number][];
  finding: (bars: Bars) => string;
}

const counted = (count: number, one: string, many: string, none: string) => (count === 0 ? none : count === 1 ? `1 image ${one}` : `${count.toLocaleString()} images ${many}`);

/** Where a distance of two images begins to count as a copy, in the quality check as well. */
const NEAR_COPY = 7 / 64;

const QUALITY_CHARTS: ImageChart[] = [
  {
    name: 'brightness',
    title: 'Brightness',
    info: 'The average of all pixels, from 0 for black to 1 for white. Below 0.15 and above 0.85 an image counts as a problem.',
    format: score,
    words: [[0, 'dark'], [0.5, '0.5'], [1, 'bright']],
    zones: [[0, 0.15], [0.85, 1]],
    finding: (bars) => {
      const [dark, bright] = [countBelow(bars, 0.15), countFrom(bars, 0.85)];
      const found = [dark > 0 && `${dark.toLocaleString()} too dark`, bright > 0 && `${bright.toLocaleString()} too bright`].filter(Boolean);
      return found.length > 0 ? found.join(', ') : 'No image is too dark or too bright';
    },
  },
  {
    name: 'laplacian',
    title: 'Sharpness',
    info: 'How strong the edges in an image are (the variance of its Laplacian). Below 75 an image counts as blurred. The scale is logarithmic.',
    format: whole,
    words: [[18, 'blurred'], [500, '500'], [19000, 'sharp']],
    zones: [[18, 75]],
    finding: (bars) => counted(countBelow(bars, 75), 'is blurred', 'are blurred', 'No image is blurred'),
  },
  {
    name: 'contrast',
    title: 'Contrast',
    info: 'How much the pixels of an image differ in light. Below 0.15 an image counts as flat.',
    format: score,
    words: [[0, 'flat'], [0.5, '0.5'], [1, 'strong']],
    zones: [[0, 0.15]],
    finding: (bars) => counted(countBelow(bars, 0.15), 'is flat', 'are flat', 'No image is flat'),
  },
  {
    name: 'colorfulness',
    title: 'Colorfulness',
    info: 'The distance between the strongest and the weakest of red, green and blue, on average over the image.',
    format: score,
    words: [[0, 'gray'], [0.25, '0.25'], [0.5, 'vivid']],
    finding: (bars) => counted(countBelow(bars, 0.02), 'is almost gray', 'are almost gray', 'No image is gray'),
  },
  {
    name: 'quality',
    title: 'Overall quality',
    info: 'Sharpness, brightness, contrast and uniqueness in one score.',
    format: score,
    words: [[0, 'poor'], [0.5, '0.5'], [1, 'excellent']],
    finding: ({ median }) => `Half of the images score above ${score(median ?? 0)}`,
  },
  {
    name: 'uniqueness',
    title: 'Uniqueness',
    info: 'How different an image is from the one most like it in the project. Near 0 there is a copy of it.',
    format: score,
    words: [[0, 'a copy'], [0.32, '0.3'], [0.64, 'unlike others']],
    zones: [[-1, NEAR_COPY]],
    finding: (bars) => counted(countBelow(bars, NEAR_COPY), 'is nearly a copy', 'are nearly copies', 'No two images are nearly the same'),
  },
];

const ASPECT: ChartWords = { title: 'Aspect ratio', info: 'Width divided by height. In the middle are square images.', format: score };
const FILE_SIZE: ChartWords = { title: 'File size', format: fileSize };

const CHANNELS = [
  { name: 'red', title: 'Red', color: 'var(--chart-red)' },
  { name: 'green', title: 'Green', color: 'var(--chart-green)' },
  { name: 'blue', title: 'Blue', color: 'var(--chart-blue)' },
] as const;

const ISSUES: Record<string, string> = { blur: 'Blurred', low_brightness: 'Too dark', high_brightness: 'Too bright', low_contrast: 'Low contrast', duplicate: 'Near copy' };

const side = '@min-[560px]:col-span-3';

export default function ImageBoard({ projectId, filters, onFilterUpdate, isActive }: BoardProps) {
  const [counts, setCounts] = useState<'images' | 'pixels'>('images');
  const { board, all, isFiltered, isUpdating, error, retry, isRetrying } = useBoard(projectId, filters, isActive, (asked) => imageBoardQuery(projectId, asked, counts === 'pixels'));

  if (error) return <ErrorState title="Could not load the charts" error={error} onRetry={retry} isRetrying={isRetrying} />;
  if (!board || !all) return <PanelSkeleton />;
  if (all.total === 0) return <EmptyState title="No images yet">Add images to the project to see their colors, sharpness and sizes here.</EmptyState>;

  const shared = { filters, onFilterUpdate };
  const isChecked = all.check.measured > 0;
  const { bars } = board;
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
        <SizeTile board={board} all={all} isFiltered={isFiltered} {...shared} />
        <Tile
          title={ASPECT.title}
          info={ASPECT.info}
          finding={isChosen('aspect_ratio') ? chosenImages(board) : board.sizes.shown === 0 ? 'No image has a known size' : `${percentOf(sum(board.sizes.points.map(([width, height, images]) => (width > height ? images : 0))), board.sizes.shown)} are wider than tall`}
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

interface PartProps {
  board: ImageBoardData;
  all: ImageBoardData;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
}

/** Red, green and blue below each other: of each image, or of all pixels together. */
function ColorTile({ board, all, counts, onCountsChange, filters, onFilterUpdate }: PartProps & { counts: 'images' | 'pixels'; onCountsChange: (counts: 'images' | 'pixels') => void }) {
  const isPixels = counts === 'pixels';
  const { strongest } = board;
  const most = Math.max(...strongest);
  // The three share a scale, or a colour that is spread out would look as common as one that is not
  const peak = Math.max(...[...(board.pixels?.points ?? []), ...(all.pixels?.points ?? [])].flat(), Number.EPSILON);
  const finding = most === 0 ? 'No image is checked' : `${CHANNELS[strongest.indexOf(most)].title} is the strongest color in ${percentOf(most, sum(strongest))} of the images`;

  return (
    <Tile
      title="Red, green and blue"
      info="Each image: how many images have this much of a color on average. All pixels: how much of all pixels together has it, which also shows clipped shadows and lights."
      finding={finding}
      end={<Switch label="What is counted" value={counts} choices={{ images: 'Each image', pixels: 'All pixels' }} onChange={onCountsChange} />}
      className="@min-[560px]:col-span-6 @min-[1080px]:col-span-7"
    >
      <div className="grid flex-1 grid-cols-[3rem_minmax(0,1fr)_2.5rem] gap-x-3 gap-y-2.5">
        {CHANNELS.map(({ name, title, color }, channel) => {
          const median = chosenBars(name, board.bars[name].edges, filters) ? null : board.bars[name].median;
          return (
            <div key={name} className="contents">
              <span className="self-end text-xs text-gray-900">{title}</span>
              {isPixels ? (
                board.pixels?.points[channel] ? (
                  <div role="img" aria-label={`${title} of all pixels, from dark to light`} className="relative min-h-20" style={{ '--ink': color } as React.CSSProperties}>
                    <BarsOf counts={board.pixels.points[channel].map((part) => part / peak)} all={[...(all.pixels?.points[channel] ?? []).map((part) => part / peak), 1].slice(0, 32)} />
                  </div>
                ) : (
                  <p className="flex min-h-20 items-center text-xs text-gray-600">{board.pixels ? 'Not measured yet. Check the images to see it.' : 'Loading the pixels'}</p>
                )
              ) : (
                <Histogram name={name} words={{ title, format: score }} bars={board.bars[name]} all={all.bars[name]} color={color} className="min-h-20" filters={filters} onFilterUpdate={onFilterUpdate} />
              )}
              <span className="type-figure self-end text-right text-gray-600">{!isPixels && median !== null && score(median)}</span>
            </div>
          );
        })}
        <span />
        <AxisWords words={isPixels ? [[0, '0'], [0.5, '128'], [1, '255']] : [[0, '0'], [0.5, '0.5'], [1, '1']]} />
        <span className="type-figure mt-1.5 text-right text-gray-600">{!isPixels && 'median'}</span>
      </div>
    </Tile>
  );
}

const WARMTH: Axis = { from: -0.55, to: 0.55, count: 44 };
const LIGHT: Axis = { from: 0, to: 1, count: 40 };
const toneDots = (points: number[][]) => points.map(([red, green, blue]) => ({ x: red - blue, y: (red + green + blue) / 3, color: `rgb(${[red, green, blue].map((part) => Math.round(255 * part)).join(' ')})`, radius: 4.5 }));

/** Every image as a dot in its own colour. */
function ToneTile({ board, all, filters, onFilterUpdate }: Omit<PartProps, 'all'> & { all?: ImageBoardData }) {
  const dots = useMemo(() => toneDots(board.colors.points), [board.colors]);
  const others = useMemo(() => all && toneDots(all.colors.points), [all]);
  const { shown, total } = board.colors;
  const [warmth, light] = [chosenOn('warmth', WARMTH, filters), chosenOn('brightness', LIGHT, filters)];
  // Brightness alone belongs to its own chart
  const chosen = warmth && { left: warmth[0], right: warmth[1], top: light ? LIGHT.count - 1 - light[1] : 0, bottom: light ? LIGHT.count - 1 - light[0] : LIGHT.count - 1 };
  const [x, y] = [edgesOf(WARMTH), edgesOf(LIGHT)];
  const warm = dots.filter((dot) => dot.x > 0).length;

  const ranges = ({ left, right, top, bottom }: Area) => {
    const [low, high] = [LIGHT.count - 1 - bottom, LIGHT.count - 1 - top];
    return {
      warmth_min: left > 0 ? x[left] : undefined,
      warmth_max: right < WARMTH.count - 1 ? below(x[right + 1]) : undefined,
      brightness_min: low > 0 ? y[low] : undefined,
      brightness_max: high < LIGHT.count - 1 ? below(y[high + 1]) : undefined,
    };
  };

  return (
    <Tile
      title="Color of each image"
      info="Each dot is an image in its average color. Blue images are on the left, red ones on the right, bright ones at the top. Drag over dots to see these images."
      finding={chosen ? chosenImages(board) : shown === 0 ? 'No image is checked' : `${percentOf(warm, shown)} of the images are warm`}
      end={shown < total ? `${shown.toLocaleString()} of ${total.toLocaleString()} drawn` : undefined}
      className="@min-[560px]:col-span-6 @min-[1080px]:col-span-5"
    >
      <Scatter
        label="Color of each image"
        x={WARMTH}
        y={LIGHT}
        dots={dots}
        others={others}
        line={0}
        chosen={chosen}
        describe={({ left, right, top, bottom }) => `Red minus blue ${score(x[left])} to ${score(x[right + 1])}, brightness ${score(y[LIGHT.count - 1 - bottom])} to ${score(y[LIGHT.count - top])}`}
        onChoose={(area) => onFilterUpdate(area ? ranges(area) : { warmth_min: undefined, warmth_max: undefined, brightness_min: undefined, brightness_max: undefined })}
        className="min-h-64 flex-1"
      >
        <ToneMark />
      </Scatter>
      <AxisWords words={[[0, 'blue'], [0.5, 'neutral'], [1, 'red']]} />
    </Tile>
  );
}

function ToneMark() {
  const numbers = usePointedImage()?.numbers;
  return numbers?.warmth != null && numbers.brightness != null ? <Ring x={WARMTH} y={LIGHT} at={[numbers.warmth, numbers.brightness]} /> : null;
}

/** The largest number before an edge, near enough for numbers of this size. */
const below = (edge: number) => edge - 1e-9;
const chosenOn = (name: 'warmth' | 'brightness', axis: Axis, filters: ImageFilterContract) => chosenBars(name, edgesOf(axis), filters);

const SIZE_CELLS = 40;
const sizeDots = (points: number[][], most: number) => points.map(([width, height, images]) => ({ x: width, y: height, radius: 3 + 6 * Math.sqrt(images / most) }));

/** Width against height. The size of a dot is the number of images. */
function SizeTile({ board, all, isFiltered, filters, onFilterUpdate }: PartProps & { isFiltered: boolean }) {
  // The scale is that of all images, so that nothing moves when a filter changes
  const { x, y } = useMemo(() => {
    const points = all.sizes.points.length > 0 ? all.sizes.points : [[1, 1, 0]];
    return { x: pixelAxis(points.map(([width]) => width), SIZE_CELLS), y: pixelAxis(points.map(([, height]) => height), SIZE_CELLS) };
  }, [all.sizes]);
  const most = Math.max(...all.sizes.points.map(([, , images]) => images), 1);
  const dots = useMemo(() => sizeDots(board.sizes.points, most), [board.sizes, most]);
  const others = useMemo(() => (isFiltered ? sizeDots(all.sizes.points, most) : undefined), [all.sizes, isFiltered, most]);

  const { points, shown, total } = board.sizes;
  const { width_min, width_max, height_min, height_max } = filters;
  const hasOwn = [width_min, width_max, height_min, height_max].some((end) => end !== undefined);
  const cell = (axis: Axis, value: number, isEnd?: boolean) => Math.max(0, Math.min(axis.count - 1, Math.floor(onAxis(axis, value + (isEnd ? 0 : 1e-6)) * axis.count)));
  const chosen = hasOwn
    ? { left: cell(x, width_min ?? 0), right: cell(x, width_max ?? Infinity, true), top: y.count - 1 - cell(y, height_max ?? Infinity, true), bottom: y.count - 1 - cell(y, height_min ?? 0) }
    : null;
  const ranges = ({ left, right, top, bottom }: Area) => [pixelRange(x, left, right), pixelRange(y, y.count - 1 - bottom, y.count - 1 - top)];

  return (
    <Tile
      title="Image size"
      info="Each dot is a size, and the larger it is, the more images have it. Drag over dots to see these images."
      finding={chosen ? chosenImages(board) : points.length === 0 ? 'No image has a known size' : `${percentOf(points[0][2], total)} are ${points[0][0]} × ${points[0][1]} px`}
      end={shown === total ? plural(points.length, 'size') : `the ${points.length} most common`}
      className={side}
    >
      <Scatter
        label="Image size"
        x={x}
        y={y}
        dots={dots}
        others={others}
        chosen={chosen}
        describe={(area) => {
          const [width, height] = ranges(area);
          const inside = sum(points.map(([w, h, images]) => (w >= width.min && w <= width.max && h >= height.min && h <= height.max ? images : 0)));
          return `${width.min} to ${width.max} px wide, ${height.min} to ${height.max} px high${shown === total ? `. ${plural(inside, 'image')}` : ''}`;
        }}
        onChoose={(area) => {
          const [width, height] = area ? ranges(area) : [];
          onFilterUpdate({ width_min: width?.min, width_max: width?.max, height_min: height?.min, height_max: height?.max });
        }}
        className="min-h-32 flex-1"
      >
        <SizeMark x={x} y={y} />
      </Scatter>
      <AxisWords words={[[0, `${x.from.toLocaleString()} px wide`], [1, x.to.toLocaleString()]]} />
    </Tile>
  );
}

function SizeMark({ x, y }: { x: Axis; y: Axis }) {
  const numbers = usePointedImage()?.numbers;
  return numbers?.width && numbers.height ? <Ring x={x} y={y} at={[numbers.width, numbers.height]} /> : null;
}

interface CountTileProps {
  title: string;
  info?: string;
  items: ImageBoardData['tags'];
  all: ImageBoardData['tags'];
  name?: (name: string) => string;
  /** From the name of the most common one, or nothing. */
  finding: (most: string | undefined, images: number) => string;
  chosen?: string[];
  onChoose: (ids: string[]) => void;
  className: string;
}

/** Images by name: of a problem or a tag. */
function CountTile({ title, info, items, all, name = (given) => given, finding, chosen = [], onChoose, className }: CountTileProps) {
  const images = new Map(items.map((item) => [item.id, item.images]));
  const longest = Math.max(...all.map((item) => item.images));
  const most = items.reduce<(typeof items)[number] | undefined>((best, item) => (item.images > (best?.images ?? 0) ? item : best), undefined);
  return (
    <Tile title={title} info={info} finding={finding(most && name(most.name), most?.images ?? 0)} className={className}>
      <Rows
        noun={title.toLowerCase()}
        chosen={chosen}
        onPick={(id, isAdding) => onChoose(pick(chosen, id, isAdding))}
        rows={all.map((item) => {
          const count = images.get(item.id) ?? 0;
          return {
            id: item.id,
            name: name(item.name),
            color: title === 'Tags' ? item.color : undefined,
            title: `${name(item.name)}: ${plural(count, 'image')}`,
            value: count.toLocaleString(),
            content: <Lengths parts={[{ count, color: 'var(--color-brand-500)' }]} all={item.images} most={longest} />,
          };
        })}
      />
    </Tile>
  );
}

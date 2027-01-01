import { memo, type CSSProperties } from 'react';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Bars } from '@/types/explore-boards';
import type { BoardProps } from '../panelRegistry';
import { barsFilter, chosenBars, noRange, placeOf, type Area, type RangeOf } from './board-logic';
import { Plot } from './Plot';
import { usePointedImage } from './pointed-image-context';

export interface ChartWords {
  title: string;
  info?: string;
  format: (value: number) => string;
  /** One or more, such as `box`. */
  noun?: [one: string, many: string];
}

interface HistogramProps {
  name: RangeOf;
  words: ChartWords;
  bars: Bars;
  /** The same for all images of the project, drawn in grey behind. */
  all: Bars;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
  /** A colour of the theme. */
  color?: string;
  /** Striped areas in which an image counts as a problem. */
  zones?: readonly (readonly [from: number, to: number])[];
  /** Dashed lines. */
  limits?: readonly number[];
  /** Only whole numbers, so a bar ends with the last one in it. */
  isWhole?: boolean;
  className?: string;
}

export function Histogram({ name, words, bars, all, filters, onFilterUpdate, color = 'var(--color-brand-500)', zones = [], limits = [], isWhole, className }: HistogramProps) {
  const { edges, highs, counts, images } = bars;
  const chosen = chosenBars(name, edges, filters);
  const last = counts.length - 1;

  const describe = ({ left, right }: Area) => {
    const [from, to] = [words.format(edges[left]), words.format(isWhole ? highs[right] : edges[right + 1])];
    const range = right === last ? `${from} or more` : left === 0 && !isWhole ? `up to ${to}` : from === to ? from : `${from} to ${to}`;
    const inside = (numbers: number[]) => numbers.slice(left, right + 1).reduce((total, count) => total + count, 0);
    const found = plural(inside(counts), ...(words.noun ?? (['image', 'images'] as const)));
    // One image can have objects in several bars, so only of one bar the number of images is known
    return `${words.title}: ${range}. ${found}${images && left === right ? ` in ${plural(images[left], 'image')}` : ''}`;
  };

  return (
    <Plot
      label={words.title}
      columns={counts.length}
      chosen={chosen && { left: chosen[0], right: chosen[1], top: 0, bottom: 0 }}
      describe={describe}
      onChoose={(area) => onFilterUpdate(area ? barsFilter(name, bars, area.left, area.right) : noRange(name))}
      className={cn('flex-1', className)}
      style={{ '--ink': color } as CSSProperties}
    >
      <BarsOf counts={counts} all={all.counts} first={chosen?.[0]} last={chosen?.[1]} />
      {zones.map(([from, to]) => (
        <span key={from} aria-hidden="true" className="chart-zone absolute inset-y-0" style={{ left: `${100 * placeOf(edges, from)}%`, right: `${100 * (1 - placeOf(edges, to))}%` }} />
      ))}
      {limits.map((limit) => (
        <span key={limit} aria-hidden="true" className="pointer-events-none absolute inset-y-0 border-l border-dashed border-gray-600" style={{ left: `${100 * placeOf(edges, limit)}%` }} />
      ))}
      <Marks name={name} edges={edges} />
    </Plot>
  );
}

/** Drawn again only when a number or the choice changes, and not with every move of the pointer. */
export const BarsOf = memo(function BarsOf({ counts, all, first = 0, last = Infinity }: { counts: number[]; all: number[]; first?: number; last?: number }) {
  // While the numbers of all images load, or when new images came in between
  const most = Math.max(...counts, ...all, Number.EPSILON);
  return (
    <div aria-hidden="true" className="absolute inset-0 flex items-end gap-px">
      {counts.map((count, bar) => (
        <span key={bar} className={cn('group relative h-full flex-1 hover:bg-tint/5', (bar < first || bar > last) && 'opacity-35')}>
          <span className="absolute inset-x-0 bottom-0 bg-others" style={{ height: `${(100 * (all[bar] ?? 0)) / most}%` }} />
          <span className="absolute inset-x-0 bottom-0 bg-(--ink)" style={{ height: `${(100 * count) / most}%`, minHeight: count > 0 ? 2 : undefined }} />
        </span>
      ))}
    </div>
  );
});

/** Where the image under the pointer stands, or each of its boxes or polygons. */
function Marks({ name, edges }: { name: RangeOf; edges: number[] }) {
  const image = usePointedImage();
  if (!image) return null;
  const [, kind, field] = /^(box|polygon|object)_(size|ratio|width|height|points|fill|red|green|blue|brightness|contrast|laplacian|colorfulness)$/.exec(name) ?? [];
  const values = kind ? image.objects.filter((object) => kind === 'object' || object.kind === kind).map((object) => object[field as 'size']) : [image.numbers[name]];
  const places = [...new Set(values.filter((value) => value != null).map((value) => placeOf(edges, value)))];
  return places.map((place) => (
    <span key={place} aria-hidden="true" className={cn('pointer-events-none absolute -bottom-1 z-10 -ml-px w-0.5 bg-(--chart-mark)', kind ? 'top-2/3' : 'top-0')} style={{ left: `${100 * place}%` }} />
  ));
}

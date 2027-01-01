import { memo, useMemo, useState, type CSSProperties } from 'react';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Bars } from '@/types/explore-boards';
import type { BoardProps } from '../panelRegistry';
import { barsFilter, chosenBars, isChosen, noRange, placeOf, type Area, type RangeOf } from './board-logic';
import { Frame } from './Frame';
import { NumberFields } from './NumberFields';
import { Plot } from './Plot';
import { usePointedImage } from './pointed-image-context';
import { RangeBar } from './RangeBar';
import { countTicks, handlePlaces, movedFilter, valueTicks, withUnit, written, type Chosen, type Measure, type Tick } from './range-logic';

/** What a chart of one number is about. */
export interface ChartWords {
  title: string;
  info?: string;
  measure: Measure;
  /** Values for below the chart where the scale is not even, the most important first. */
  only?: readonly number[];
  /** What the ends of the scale mean. */
  words?: readonly [first: string, last?: string];
  /** The last bar also has everything above it. */
  isOpen?: boolean;
  /** One or more, such as `box`. */
  noun?: [one: string, many: string];
}

interface HistogramProps {
  name: RangeOf;
  words: ChartWords;
  bars: Bars;
  /** The same for all images of the project, drawn as a thin line. */
  all: Bars;
  filters: ImageFilterContract;
  onFilterUpdate: BoardProps['onFilterUpdate'];
  /** A colour of the theme. */
  color?: string;
  /** Striped areas in which an image counts as a problem. */
  zones?: readonly (readonly [from: number, to: number])[];
  /** Dashed lines. */
  limits?: readonly number[];
  /** Of the plot. */
  height?: string;
}

/** Below the numbers of a chart one chooses a range of them: by its bars, by two handles or by typing. */
export function Histogram({ name, words, bars, all, filters, onFilterUpdate, color = 'var(--color-brand-500)', zones = [], limits = [], height = 'h-[130px]' }: HistogramProps) {
  const { edges, highs, counts, images } = bars;
  const { title, measure, noun = ['image', 'images'] } = words;
  /** What is chosen once the pointer lets go. The gallery stays as it is until then. */
  const [draft, setDraft] = useState<Chosen | null>(null);
  const last = counts.length - 1;
  const chosen = chosenBars(name, edges, filters);
  const before: Chosen = chosen ?? [0, last];
  const shown = draft ?? chosen;
  const inFields = draft ? { ...filters, ...movedFilter(name, bars, before, draft, filters) } : filters;
  const hasChoice = draft ? draft[0] > 0 || draft[1] < last : isChosen(name, filters);
  const ticks = useMemo(() => valueTicks(edges, measure, words), [edges, measure, words]);

  const describe = ({ left, right }: Area) => {
    const to = measure.isWhole ? highs[right] : edges[right + 1];
    const [from, upTo] = [written(edges[left], measure), written(to, measure)];
    const range = right === last ? `${withUnit(edges[left], measure)} or more` : left === 0 && !measure.isWhole ? `up to ${withUnit(to, measure)}` : from === upTo ? withUnit(to, measure) : `${from} to ${withUnit(to, measure)}`;
    const found = plural(counts.slice(left, right + 1).reduce((total, count) => total + count, 0), ...noun);
    // One image can have objects in several bars, so only of one bar the number of images is known
    return `${title}: ${range}. ${found}${images && left === right ? ` in ${plural(images[left], 'image')}` : ''}`;
  };
  const clear = () => onFilterUpdate(noRange(name));
  const toBars = ({ left, right }: Area) => [left, right] as const;

  return (
    <div>
      <BarsFrame counts={counts} ticks={ticks} height={height}>
        <Plot
          label={title}
          columns={counts.length}
          chosen={chosen && { left: chosen[0], right: chosen[1], top: 0, bottom: 0 }}
          describe={describe}
          onChoose={(area) => (area ? onFilterUpdate(barsFilter(name, bars, ...toBars(area))) : clear())}
          onDraft={(area) => setDraft(area && toBars(area))}
          isPlain
          className="absolute inset-0"
          style={{ '--ink': color } as CSSProperties}
        >
          <BarsOf counts={counts} first={shown?.[0]} last={shown?.[1]} />
          <Spread counts={counts} all={all.counts} />
          {zones.map(([from, to]) => (
            <span key={from} aria-hidden="true" className="chart-zone absolute inset-y-0" style={{ left: `${100 * placeOf(edges, from)}%`, right: `${100 * (1 - placeOf(edges, to))}%` }} />
          ))}
          {limits.map((limit) => (
            <span key={limit} aria-hidden="true" className="pointer-events-none absolute inset-y-0 border-l border-dashed border-gray-600" style={{ left: `${100 * placeOf(edges, limit)}%` }} />
          ))}
          <Marks name={name} edges={edges} />
        </Plot>
      </BarsFrame>
      <RangeBar
        label={title}
        count={counts.length}
        chosen={before}
        places={draft ? [draft[0] / counts.length, (draft[1] + 1) / counts.length] : handlePlaces(name, bars, filters)}
        isChosen={hasChoice}
        say={(edge) => withUnit(edges[edge], measure)}
        onDraft={setDraft}
        onChoose={(next) => (next[0] === 0 && next[1] === last ? clear() : onFilterUpdate(movedFilter(name, bars, before, next, filters)))}
        onClear={clear}
      />
      <NumberFields name={name} label={title} measure={measure} filters={inFields} scale={[edges[0], edges[counts.length]]} isChosen={hasChoice} onChange={onFilterUpdate} onClear={clear} />
    </div>
  );
}

/** The ground of a chart of bars: lines at round counts, and values below. */
export function BarsFrame({ counts, ticks, height, children }: { counts: number[]; ticks: Tick[]; height: string; children: React.ReactNode }) {
  const most = Math.max(...counts, 1);
  return (
    <Frame lines={countTicks(Math.max(...counts, 0)).map((count) => ({ at: count / most, text: count.toLocaleString(undefined, { notation: 'compact' }) }))} ticks={ticks} className={height}>
      {children}
    </Frame>
  );
}

/** Drawn again only when a number or the choice changes, and not with every move of the pointer. */
export const BarsOf = memo(function BarsOf({ counts, first = 0, last = Infinity, most = Math.max(...counts, Number.EPSILON) }: { counts: number[]; first?: number; last?: number; /** What fills the whole height. */ most?: number }) {
  return (
    <div aria-hidden="true" className="absolute inset-0 flex items-end gap-px">
      {counts.map((count, bar) => (
        <span key={bar} className="group/bar relative h-full flex-1 hover:bg-tint/5">
          <span className={cn('absolute inset-x-0 bottom-0 group-hover/bar:brightness-75', bar < first || bar > last ? 'bg-others' : 'bg-(--ink)')} style={{ height: `${(100 * count) / most}%`, minHeight: count > 0 ? 2 : undefined }} />
        </span>
      ))}
    </div>
  );
});

/** How all images are spread, as high as the bars whatever their number, so that the two can be compared. Not there when they are the same. */
export const Spread = memo(function Spread({ counts, all }: { counts: number[]; all: number[] }) {
  if (all.length !== counts.length || all.every((count, bar) => count === counts[bar])) return null;
  const most = Math.max(...all, Number.EPSILON);
  const path = `M0 100${all.map((count, bar) => `V${100 - (100 * count) / most}H${bar + 1}`).join('')}V100`;
  const line = (className: string, width: number) => <path d={path} fill="none" className={className} strokeWidth={width} vectorEffect="non-scaling-stroke" />;
  return (
    <svg aria-hidden="true" data-spread viewBox={`0 0 ${all.length} 100`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full overflow-visible">
      {/* A pale edge, so that it can be seen in front of the bars */}
      {line('stroke-background', 3)}
      {line('stroke-gray-500', 1)}
    </svg>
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

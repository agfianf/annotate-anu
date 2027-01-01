/** From a place in a chart to the filter that finds exactly what is counted there, and back. And what a chart says. */

import type { ImageFilterContract, RangeFields, RangeName } from '@/lib/explore-filter-contract';
import type { Bars, Heat } from '@/types/explore-boards';

/** Cells of a chart, each end included. A chart of bars has one row. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type RangeOf = RangeName | 'file_size' | 'width' | 'height';

/** The two fields of the filter for a number. */
export const rangeEnds = (name: RangeOf) => [`${name}_min`, `${name}_max`] as [keyof RangeFields, keyof RangeFields];

/** The filter for the bars `first` to `last`. Bars at the edge are open on that side, because they also hold what lies outside the chart. */
export function barsFilter(name: RangeOf, { edges, highs }: Pick<Bars, 'edges' | 'highs'>, first: number, last: number): RangeFields {
  const [min, max] = rangeEnds(name);
  return { [min]: first > 0 ? edges[first] : undefined, [max]: last < highs.length - 1 ? highs[last] : undefined };
}

/** Takes the filter off. */
export const noRange = (name: RangeOf): RangeFields => barsFilter(name, { edges: [0], highs: [0] }, 0, 0);

/** In which bar a number is. */
export function barOf(edges: readonly number[], value: number): number {
  const next = edges.findIndex((edge, place) => place > 0 && value < edge);
  return next === -1 ? edges.length - 2 : next - 1;
}

/** The bars that the filters choose, or nothing when they say nothing about this number. */
export function chosenBars(name: RangeOf, edges: readonly number[], filters: ImageFilterContract): [first: number, last: number] | null {
  const [min, max] = rangeEnds(name).map((end) => filters[end]);
  if (min === undefined && max === undefined) return null;
  return [min === undefined ? 0 : barOf(edges, min), max === undefined ? edges.length - 2 : barOf(edges, max)];
}

/** Whether the filters say anything about this number. */
export const isChosen = (name: RangeOf, filters: ImageFilterContract) => rangeEnds(name).some((end) => filters[end] !== undefined);

/** What a chart cannot show because its number is unknown. `total` is what the chart would have with all of them, and `why` such as `not measured`. */
export function leftOut(total: number, inChart: number, [one, many]: readonly [string, string], why: string): string | undefined {
  const missing = total - inChart;
  return missing > 0 ? `Left out: ${missing.toLocaleString()} ${missing === 1 ? one : many} ${why}` : undefined;
}

/** How far to the right a number stands, from 0 to 1. All bars are equally wide, whatever they span. */
export function placeOf(edges: readonly number[], value: number): number {
  const bar = barOf(edges, value);
  const within = (value - edges[bar]) / (edges[bar + 1] - edges[bar]);
  return (bar + Math.max(0, Math.min(1, within))) / (edges.length - 1);
}

export const sum = (numbers: readonly number[]) => numbers.reduce((total, number) => total + number, 0);

/** Of a chart, what is in bars that end at `limit` or before, or that begin at it or after. */
export const countBelow = ({ edges, counts }: Bars, limit: number) => sum(counts.filter((_, bar) => edges[bar + 1] <= limit));
export const countFrom = ({ edges, counts }: Bars, limit: number) => sum(counts.filter((_, bar) => edges[bar] >= limit));

/** "27%". Rounding must hide neither the first nor the last one. */
export function percentOf(part: number, total: number): string {
  if (part === 0 || total === 0) return '0%';
  return `${part === total ? 100 : Math.min(99, Math.max(1, Math.round((100 * part) / total)))}%`;
}

export const capital = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export const regionFilter = ({ left, top, right, bottom }: Area) => [left, top, right, bottom].join(',');

export function regionArea(region: string | undefined): Area | null {
  const [left, top, right, bottom] = region?.split(',').map(Number) ?? [];
  return bottom === undefined ? null : { left, top, right, bottom };
}

export const isSameArea = (one: Area | null, other: Area) =>
  !!one && one.left === other.left && one.top === other.top && one.right === other.right && one.bottom === other.bottom;

/** How much more often the middle of the images is covered than their edge. */
export function heatFinding({ cells, columns, rows, objects }: Heat): string {
  if (objects === 0) return 'None in these images';
  const mean = (isMeant: (x: number, y: number) => boolean) => {
    const meant = cells.filter((_, cell) => isMeant((cell % columns) / columns, Math.floor(cell / columns) / rows));
    return sum(meant) / meant.length;
  };
  const middle = mean((x, y) => x >= 0.3 && x < 0.7 && y >= 0.3 && y < 0.7);
  const edge = mean((x, y) => x < 0.12 || x >= 0.88 || y < 0.12 || y >= 0.88);
  if (middle > 0 && edge === 0) return 'None reaches the edge';
  if (middle === 0) return edge === 0 ? 'None in the middle or at the edge' : 'None reaches the middle';
  const times = middle / edge;
  if (times >= 1.5) return `The middle is covered ${times.toFixed(1)} times as often as the edge`;
  return times <= 0.67 ? `The edge is covered ${(1 / times).toFixed(1)} times as often as the middle` : 'They are spread over the whole image';
}

/** How strong the color of a cell is, in percent. One in a place that is otherwise empty still has to be seen. */
export function strengthOf(count: number, most: number, isLogarithmic = false): number {
  if (count === 0) return 0;
  return Math.round(8 + 92 * (isLogarithmic ? Math.log1p(count) / Math.log1p(most) : (count / most) ** 0.8));
}

export const shade = (color: string, strength: number) => `color-mix(in srgb, ${color} ${strength}%, var(--band))`;

/** An even grid over the numbers of a chart of dots: `count` cells from `from` to `to`. */
export interface Axis {
  from: number;
  to: number;
  count: number;
}

export const onAxis = ({ from, to }: Axis, value: number) => Math.max(0, Math.min(1, (value - from) / (to - from)));
export const edgesOf = ({ from, to, count }: Axis) => Array.from({ length: count + 1 }, (_, place) => from + ((to - from) * place) / count);

/** Room around the smallest and the largest number, in whole pixels. */
export function pixelAxis(values: readonly number[], count: number): Axis {
  const [smallest, largest] = [Math.min(...values), Math.max(...values)];
  const room = Math.max(count / 2, (largest - smallest) * 0.06);
  return { from: Math.floor(smallest - room), to: Math.ceil(largest + room), count };
}

/** Whole pixels from cell `first` to cell `last`. */
export function pixelRange(axis: Axis, first: number, last: number): { min: number; max: number } {
  const edges = edgesOf(axis);
  return { min: Math.max(0, Math.ceil(edges[first])), max: Math.ceil(edges[last + 1]) - 1 };
}

/** One more or one less, as the check marks in front of the names say. */
export const pick = (chosen: readonly string[], id: string) => (chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id]);

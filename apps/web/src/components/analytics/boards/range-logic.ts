/** What makes a chart of bars readable and usable: round counts at its side, round values below it, and the way from a handle or a typed number to the filter and back. */

import type { ImageFilterContract, RangeFields } from '@/lib/explore-filter-contract';
import type { Bars } from '@/types/explore-boards';
import { barOf, barsFilter, placeOf, rangeEnds, type RangeOf } from './board-logic';

/** How the numbers of a chart are written for people, and read back from a field. */
export interface Measure {
  /** What one of the unit is in the numbers of the filter, such as 1024 for a KB. */
  by?: number;
  /** After the decimal point, at most. */
  digits: number;
  unit?: string;
  /** The filter takes no decimals. */
  isWhole?: boolean;
}

export const PIXELS: Measure = { digits: 0, unit: 'px', isWhole: true };
/** From 0 to 1, and the ratio of two sides. */
export const SCORE: Measure = { digits: 3 };
export const PERCENT: Measure = { by: 0.01, digits: 0, unit: '%' };
export const COUNT: Measure = { digits: 0, isWhole: true };

/** In the unit that fits the largest file of a chart. */
export const fileMeasure = (largest: number): Measure => (largest < 1024 ** 2 ? { by: 1024, digits: 1, unit: 'KB', isWhole: true } : { by: 1024 ** 2, digits: 2, unit: 'MB', isWhole: true });

const numberOf = (value: number, { by = 1, digits }: Measure) => Number((value / by).toFixed(digits));
export const written = (value: number, measure: Measure) => numberOf(value, measure).toLocaleString(undefined, { maximumFractionDigits: measure.digits });
/** "40%", but "40 px". */
const unitAfter = ({ unit }: Measure) => (!unit ? '' : unit === '%' ? unit : ` ${unit}`);
export const withUnit = (value: number, measure: Measure) => written(value, measure) + unitAfter(measure);

/** For a sentence or beside a name: two decimals say enough. */
export const roughly = (value: number, measure: Measure) => withUnit(value, { ...measure, digits: Math.min(measure.digits, 2) });

/** Two or three round counts for the lines behind the bars. */
export function countTicks(most: number): number[] {
  if (most < 1) return [];
  const size = 10 ** Math.floor(Math.log10(most));
  const step = [5, 2, 1, 4, 0.5].map((part) => part * size).find((part) => part >= 1 && Math.floor(most / part) >= 2 && Math.floor(most / part) <= 3) ?? 1;
  return Array.from({ length: Math.floor(most / step) }, (_, place) => step * (place + 1));
}

export interface Tick {
  /** From 0 at the left to 1. */
  at: number;
  text: string;
}

interface TickOptions {
  /** The values, the most important first. Without them they are round and evenly spread, which fits a scale that is even itself. */
  only?: readonly number[];
  /** Instead of a number at the ends of the scale, such as "dark" and "bright". */
  words?: readonly [first: string, last?: string];
  /** The last bar also has everything above it. */
  isOpen?: boolean;
}

/** Of the narrowest plot, 250 px, what one letter of the axis takes. */
const LETTER = 7.2 / 250;

function roundValues(from: number, to: number, { by = 1, digits }: Measure, most: number): number[] {
  const size = 10 ** Math.floor(Math.log10((to - from) / by / most)) * by;
  const steps = [1, 2, 2.5, 5, 10, 20].map((part) => part * size);
  const step = steps.find((part) => (to - from) / part <= most + 1e-9 && Number.isInteger(Number(((part / by) * 10 ** digits).toFixed(6)))) ?? to - from;
  const values: number[] = [];
  for (let place = Math.ceil(from / step - 1e-9); place * step <= to + step * 1e-9; place++) values.push(Number((place * step).toPrecision(12)));
  return values;
}

/** Three to five values for below the bars. One that would touch another is left out, and the first one has the unit. */
export function valueTicks(edges: readonly number[], measure: Measure, { only, words = [''], isOpen }: TickOptions = {}): Tick[] {
  const [from, to] = [edges[0], edges.at(-1)!];
  const values = only ?? roundValues(from, to, measure, 4);
  const inside = values.filter((value) => value >= from && value <= to && !(words[0] && value === from) && !(words[1] && value === to));
  const first = Math.min(...inside);
  const textOf = (value: number) => written(value, measure) + (isOpen && (value === to || (measure.isWhole && value === to - 1)) ? '+' : '') + (value === first ? unitAfter(measure) : '');

  // The words have their places, then the values in their order
  const taken: [number, number][] = [words[0] && [0, words[0].length * LETTER], words[1] && [1 - words[1].length * LETTER, 1]].filter((place): place is [number, number] => typeof place === 'object');
  const shown = inside.flatMap((value) => {
    const bar = barOf(edges, value);
    // A bar for one number alone has its name below its middle
    const isOwn = measure.isWhole && edges[bar + 1] - edges[bar] === 1 && value < to;
    const at = placeOf(edges, value) + (isOwn ? 0.5 / (edges.length - 1) : 0);
    const width = textOf(value).length * LETTER;
    const left = Math.max(0, Math.min(1 - width, at - width / 2));
    if (taken.some(([start, end]) => left < end + LETTER && left + width > start - LETTER)) return [];
    taken.push([left, left + width]);
    return [{ at, text: textOf(value) }];
  });
  return [
    ...(words[0] ? [{ at: 0, text: words[0] }] : []),
    ...shown.sort((one, other) => one.at - other.at),
    ...(words[1] ? [{ at: 1, text: words[1] }] : []),
  ];
}

export type Chosen = readonly [first: number, last: number];

/** Where the two handles stand, from 0 to 1. A typed number can be within a bar. */
export function handlePlaces(name: RangeOf, { edges, highs }: Pick<Bars, 'edges' | 'highs'>, filters: ImageFilterContract): [from: number, to: number] {
  const [min, max] = rangeEnds(name).map((end) => filters[end]);
  if (max === undefined) return [min === undefined ? 0 : placeOf(edges, min), 1];
  const bar = barOf(edges, max);
  return [min === undefined ? 0 : placeOf(edges, min), max >= highs[bar] ? (bar + 1) / highs.length : placeOf(edges, max)];
}

/** The filter after a handle was moved, or both. An end that stayed keeps its number, which can be a typed one. */
export function movedFilter(name: RangeOf, bars: Pick<Bars, 'edges' | 'highs'>, before: Chosen, next: Chosen, filters: ImageFilterContract): RangeFields {
  const [min, max] = rangeEnds(name);
  const moved = barsFilter(name, bars, ...next);
  return { [min]: next[0] === before[0] ? filters[min] : moved[min], [max]: next[1] === before[1] ? filters[max] : moved[max] };
}

/** What stands in a field: no thousands separator, so that it can be read back wherever somebody lives. */
export const fieldText = (value: number | undefined, measure: Measure) => (value === undefined ? '' : String(numberOf(value, measure)));

/** What this browser writes between thousands, as the axis of a chart does. */
const THOUSANDS = new Intl.NumberFormat().formatToParts(1234567).find(({ type }) => type === 'group')?.value ?? '';

/**
 * Reads "1200", "1,200", "0,5" and "4:3". Nothing for what is no number.
 *
 * A comma or a point can stand before decimals or between thousands. For a number without decimals three digits after it are thousands, whichever it is. With up to two decimals they are so after the sign that this browser writes between thousands, and with three they never are.
 */
export function readNumber(text: string, digits = 0, thousands = THOUSANDS): number | null {
  const ratio = /^\s*([\d.]+)\s*:\s*([\d.]+)\s*$/.exec(text);
  if (ratio) {
    const value = Number(ratio[1]) / Number(ratio[2]);
    return Number.isFinite(value) ? value : null;
  }
  const plain = text.replace(/[\s_'’]/g, '');
  const isGroupedBy = (sign: string) => (digits === 0 || (digits < 3 && sign === thousands)) && (sign === ',' ? /^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/ : /^-?[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/).test(plain);
  const sign = [',', '.'].find(isGroupedBy);
  const value = Number((sign ? plain.replaceAll(sign, '') : plain).replace(',', '.'));
  return plain === '' || !Number.isFinite(value) ? null : value;
}

/**
 * The filter for two typed numbers, just as they were typed. An empty field leaves its side open. A field that nobody changed keeps its number: what it shows is rounded, and the rounded one could take in a bar more.
 */
export function typedFilter(name: RangeOf, texts: readonly [string, string], filters: ImageFilterContract, measure: Measure): { filter: RangeFields } | { problem: string } {
  const fields = rangeEnds(name);
  const [min, max] = texts.map((text, end) => {
    const now = filters[fields[end]];
    if (text.trim() === fieldText(now, measure)) return now;
    if (text.trim() === '') return undefined;
    const typed = readNumber(text, measure.digits);
    if (typed === null) return NaN;
    const value = typed * (measure.by ?? 1);
    return measure.isWhole ? Math.round(value) : value;
  });
  if (Number.isNaN(min) || Number.isNaN(max)) return { problem: 'This is not a number' };
  if (min !== undefined && max !== undefined && min > max) return { problem: 'The first number has to be the smaller one' };
  return { filter: { [fields[0]]: min, [fields[1]]: max } };
}

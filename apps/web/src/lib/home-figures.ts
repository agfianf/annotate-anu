/** What the charts on Home say and how they are divided, without anything of the screen. */

/** Annotations made on one day of the calendar. */
export interface DayCount {
  /** Such as 2026-10-09. */
  date: string;
  mine: number;
  others: number;
}

const sumOf = (days: readonly DayCount[]) => days.reduce((sum, { mine, others }) => sum + mine + others, 0);

/** The last seven days against the seven before them, so that both are as long. */
export function weekFinding(days: readonly DayCount[]): string {
  const now = sumOf(days.slice(-7));
  const before = sumOf(days.slice(-14, -7));
  const count = now === 0 ? 'None' : now.toLocaleString();
  if (now === 0 && before === 0) return 'None in the last 7 days';
  if (before === 0) return `${count} in the last 7 days, none in the 7 before`;
  if (now === 0) return `None in the last 7 days, ${before.toLocaleString()} in the 7 before`;
  const change = Math.round((100 * (now - before)) / before);
  // More than twice as many says little as a share
  if (change > 100) return `${count} in the last 7 days, up from ${before.toLocaleString()} in the 7 before`;
  if (now === before) return `${count} in the last 7 days, as many as in the 7 before`;
  if (change === 0) return `${count} in the last 7 days, about as many as in the 7 before`;
  return `${count} in the last 7 days, ${Math.abs(change).toLocaleString()}% ${change > 0 ? 'more' : 'less'} than in the 7 before`;
}

/** Without the time zone of the browser getting in between, as `new Date('2026-10-09')` would. */
export function dateOf(date: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** Round numbers for an axis, from 0 to at least `most`, in at most four steps. */
export function axisSteps(most: number): number[] {
  let step = 1;
  for (let power = 1; step * 4 < most; power *= 10) step = [power, 2 * power, 5 * power].find((size) => size * 4 >= most) ?? 10 * power;
  return Array.from({ length: Math.max(1, Math.ceil(most / step)) + 1 }, (_, index) => index * step);
}

export interface Checked {
  good: number;
  refine: number;
  bad: number;
  disputed: number;
}

export function qualityFinding({ good, refine, bad, disputed }: Checked): string {
  const total = good + refine + bad + disputed;
  if (total === 0) return 'Nothing has been judged yet';
  if (good === total) return 'All judged images and crops are good';
  if (good === 0) return 'None of the judged images and crops is good';
  // Rounding must not hide the last bad one, or the only good one
  return `${Math.min(99, Math.max(1, Math.round((100 * good) / total)))}% of the judged images and crops are good`;
}

export interface SquareFit {
  size: number;
  gap: number;
  perRow: number;
  /** How many of a day are drawn. */
  most: number;
}

/** The largest squares with which the fullest day still fits into its column. With the smallest ones some can be left over. */
export function fitSquares(fullest: number, width: number, height: number): SquareFit {
  const fits = [[21, 3], [17, 3], [12, 2], [9, 2]].map(([size, gap]): SquareFit => {
    const perRow = Math.max(1, Math.floor(width / (size + gap)));
    return { size, gap, perRow, most: perRow * Math.floor(height / (size + gap)) };
  });
  return fits.find(({ most }) => most >= fullest) ?? fits[fits.length - 1];
}

/** A square by the day of its column and its place in it, counted along the rows from the bottom. */
export interface Place {
  day: number;
  index: number;
}

/** Where an arrow key leads from a square. `counts` has the squares drawn of each day. Without a square on that side it stays. */
export function moveSquare(counts: readonly number[], perRow: number, from: Place, key: string): Place {
  const { day, index } = from;
  const inRow = index % perRow;
  const row = index - inRow;
  const filled = counts.flatMap((count, column) => (count > 0 ? [column] : []));
  const at = (column: number | undefined, wanted: number): Place => (column === undefined ? from : { day: column, index: Math.min(wanted, counts[column] - 1) });
  switch (key) {
    case 'ArrowRight':
      return inRow < perRow - 1 && index + 1 < counts[day] ? { day, index: index + 1 } : at(filled.find((column) => column > day), row);
    case 'ArrowLeft':
      return inRow > 0 ? { day, index: index - 1 } : at(filled.filter((column) => column < day).at(-1), row + perRow - 1);
    case 'ArrowUp':
      return row + perRow < counts[day] ? at(day, index + perRow) : from;
    case 'ArrowDown':
      return row > 0 ? { day, index: index - perRow } : from;
    case 'Home':
      return at(filled[0], 0);
    case 'End':
      return at(filled.at(-1), Infinity);
    default:
      return from;
  }
}

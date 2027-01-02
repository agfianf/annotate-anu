/**
 * How the panels of the overview lie on their sheet: rows of twelfths, and every row is full, so that the sheet has no holes.
 * A board is a flat list. Its rows follow from the widths: a panel that does not fit any more begins the next one.
 */

import type { BoardPanel } from './overview-client';

const ALL = 12;
/** Less than this and a panel has no room for its words. */
const LEAST = 3;
/** What the button for the width goes through, and then it begins again. */
const WIDTHS = [4, 5, 6, 7, 8, ALL];

type Row = BoardPanel[];
/** Beside a panel in its row, or in a row of its own over or under that one. */
export type Side = 'left' | 'right' | 'above' | 'below';

const sum = (row: Row) => row.reduce((total, { span }) => total + span, 0);
const resized = (panel: BoardPanel, span: number) => (panel.span === span ? panel : { ...panel, span });

/** The last panel takes what is left of its row. */
const filled = (row: Row): Row => row.map((panel, index) => (index === row.length - 1 ? resized(panel, panel.span + ALL - sum(row)) : panel));

function rowsOf(board: readonly BoardPanel[]): Row[] {
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const given of board) {
    // Each panel is there once, and a width that makes no sense is not passed on
    if (seen.has(given.id)) continue;
    seen.add(given.id);
    const panel = resized(given, Number.isFinite(given.span) ? Math.min(ALL, Math.max(LEAST, Math.round(given.span))) : ALL);
    const row = rows.at(-1);
    if (row && sum(row) + panel.span <= ALL) row.push(panel);
    else rows.push([panel]);
  }
  return rows.map(filled);
}

/** Rows that lost or got a panel, full again. Rows without one are gone. */
const flat = (rows: Row[]): BoardPanel[] => rows.filter((row) => row.length > 0).flatMap(filled);

const placeOf = (rows: Row[], id: string) => {
  const row = rows.findIndex((panels) => panels.some((panel) => panel.id === id));
  return { row, at: row < 0 ? -1 : rows[row].findIndex((panel) => panel.id === id) };
};

export const fill = (board: readonly BoardPanel[]): BoardPanel[] => rowsOf(board).flat();

/** Gives the panel this width and takes it from, or gives it to, the others in the row: the next one first, then the one before. Those that have no room left go into rows of their own, over or under this one, so that the order stays. */
function share(row: Row, at: number, span: number): Row[] {
  const before = row.slice(0, at);
  const after = row.slice(at + 1);
  const [over, under]: [Row, Row] = [[], []];
  const room = ALL - span;
  while ((before.length + after.length) * LEAST > room) {
    // The one that is farthest away
    if (after.length >= before.length) under.unshift(after.pop()!);
    else over.push(before.shift()!);
  }
  const mates = [...before, ...after];
  const nearest = mates.map((_, index) => index).sort((a, b) => distance(a) - distance(b));
  let extra = room - sum(mates);
  for (const index of nearest) {
    const mate = mates[index];
    const next = Math.max(LEAST, mate.span + extra);
    extra -= next - mate.span;
    mates[index] = resized(mate, next);
  }
  return [over, [...mates.slice(0, before.length), resized(row[at], span), ...mates.slice(before.length)], under];

  /** Of two that are as near, the one after the panel comes first. */
  function distance(index: number) {
    return index < before.length ? before.length - index : index - before.length + 0.5;
  }
}

/** The next width. At the full width it begins again, and the neighbour comes into the row. */
export function widen(board: readonly BoardPanel[], id: string): BoardPanel[] {
  const rows = rowsOf(board);
  const { row, at } = placeOf(rows, id);
  if (row < 0) return rows.flat();
  const panel = rows[row][at];
  const span = WIDTHS.find((width) => width > panel.span) ?? WIDTHS[0];
  if (rows[row].length > 1) {
    rows.splice(row, 1, ...share(rows[row], at, span));
  } else if (rows[row + 1]) {
    const [neighbour, ...rest] = rows[row + 1];
    rows.splice(row, 2, [resized(panel, span), resized(neighbour, ALL - span)], rest);
  } else if (rows[row - 1]) {
    const neighbour = rows[row - 1].at(-1)!;
    rows.splice(row - 1, 2, rows[row - 1].slice(0, -1), [resized(neighbour, ALL - span), resized(panel, span)]);
  }
  return flat(rows);
}

/** Puts a panel next to another one. Only the rows that it leaves and enters change. */
export function move(board: readonly BoardPanel[], id: string, target: string, side: Side): BoardPanel[] {
  const rows = rowsOf(board);
  const from = placeOf(rows, id);
  const isBeside = side === 'left' || side === 'right';
  if (from.row < 0 || placeOf(rows, target).row < 0 || (id === target && (isBeside || rows[from.row].length === 1))) return rows.flat();

  const [panel] = rows[from.row].splice(from.at, 1);
  const wasHere = isBeside && placeOf(rows, target).row === from.row;
  if (id !== target && !wasHere) rows[from.row] = filled(rows[from.row]);
  // A panel can leave the row it is in itself
  const to = id === target ? { row: from.row, at: 0 } : placeOf(rows, target);
  const mates = rows[to.row];
  const at = to.at + (side === 'right' ? 1 : 0);
  const [before, after] = [mates.slice(0, at), mates.slice(at)];
  if (!isBeside) rows.splice(to.row + (side === 'above' ? 0 : 1), 0, [resized(panel, ALL)]);
  // Inside its row it keeps its width
  else if (wasHere) rows[to.row] = [...before, panel, ...after];
  // In another one it takes an equal part at most
  else if ((mates.length + 1) * LEAST <= ALL) rows.splice(to.row, 1, ...share([...before, panel, ...after], at, Math.min(panel.span, Math.floor(ALL / (mates.length + 1)))));
  // No room for one more, so the row parts for it
  else rows.splice(to.row, 1, before, [resized(panel, ALL)], after);
  return flat(rows);
}

/** One step forward or back with a button. Inside a row it changes places, at the end of the row it gets one of its own, and from there it passes one row after the other. */
export function step(board: readonly BoardPanel[], id: string, by: -1 | 1): BoardPanel[] {
  const rows = rowsOf(board);
  const { row, at } = placeOf(rows, id);
  if (row < 0) return rows.flat();
  const mate = rows[row][at + by];
  if (mate) return move(board, id, mate.id, by < 0 ? 'left' : 'right');
  if (rows[row].length > 1) return move(board, id, id, by < 0 ? 'above' : 'below');
  const next = rows[row + by];
  return next ? move(board, id, next[0].id, by < 0 ? 'above' : 'below') : rows.flat();
}

/** The same where all panels are below each other and nobody sees the rows: always past exactly one panel. */
export function stepInOrder(board: readonly BoardPanel[], id: string, by: -1 | 1): BoardPanel[] {
  const panels = fill(board);
  const target = panels[panels.findIndex((panel) => panel.id === id) + by];
  return target ? moveInOrder(board, id, target.id, by > 0) : panels;
}

/** Directly before or after another panel. It joins a row only when that is the only way to get in between. */
export function moveInOrder(board: readonly BoardPanel[], id: string, target: string, isAfter: boolean): BoardPanel[] {
  const rows = rowsOf(board);
  const order = rows.flat().map((panel) => panel.id);
  const [from, to] = [order.indexOf(id), order.indexOf(target)];
  if (from < 0 || to < 0 || from === to || from === to + (isAfter ? 1 : -1)) return rows.flat();
  const row = rows[placeOf(rows, target).row];
  const isAtEnd = row.at(isAfter ? -1 : 0)!.id === target && !row.some((panel) => panel.id === id);
  return move(board, id, target, isAtEnd ? (isAfter ? 'below' : 'above') : isAfter ? 'right' : 'left');
}

/** A new panel comes first, where it is seen. Beside the first one when that fills its row alone and both are content with their usual width. */
export function add(board: readonly BoardPanel[], panel: BoardPanel, usualSpan: (id: string) => number = () => ALL): BoardPanel[] {
  const rows = rowsOf(board);
  if (placeOf(rows, panel.id).row >= 0) return rows.flat();
  const [first] = rows;
  if (first?.length === 1 && panel.span + usualSpan(first[0].id) <= ALL) rows[0] = [panel, resized(first[0], ALL - panel.span)];
  else rows.unshift([panel]);
  return flat(rows);
}

export const remove = (board: readonly BoardPanel[], id: string): BoardPanel[] => flat(rowsOf(board).map((row) => row.filter((panel) => panel.id !== id)));

/** Changes what a panel shows, such as its filter. */
export const change = (board: readonly BoardPanel[], id: string, to: Partial<BoardPanel>): BoardPanel[] => board.map((panel) => (panel.id === id ? { ...panel, ...to } : panel));

/** Panels this app does not draw, because it is older than the board or the role may not have them, stay after the panel they followed. */
export function keepHidden(saved: readonly BoardPanel[], shown: readonly BoardPanel[], isShown: (id: string) => boolean): BoardPanel[] {
  const result = [...shown];
  let previous: string | undefined;
  for (const panel of saved) {
    if (!isShown(panel.id)) result.splice(result.findIndex(({ id }) => id === previous) + 1, 0, panel);
    // Of those that were taken off, the one before counts
    if (result.some(({ id }) => id === panel.id)) previous = panel.id;
  }
  return result;
}

export const isSameBoard = (a: readonly BoardPanel[], b: readonly BoardPanel[]): boolean =>
  a.length === b.length && a.every(({ id, span, filter_id }, index) => id === b[index].id && span === b[index].span && filter_id === b[index].filter_id);

/** The panels that share a row with this one, and itself. */
export function rowOf(board: readonly BoardPanel[], id: string): string[] {
  const rows = rowsOf(board);
  return rows[placeOf(rows, id).row]?.map((panel) => panel.id) ?? [];
}

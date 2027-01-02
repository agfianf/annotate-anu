/** What the panels about the work share that is not a component. */

import { useState, type ReactNode } from 'react';

/** The room around what is not a list of rows. */
export const PADDED = 'p-4 sm:px-6 sm:py-5';
/** The edges of a row, in line with the title of the panel. */
export const ROW = 'border-b border-rule px-4 last:border-b-0 sm:px-6';

/** The first of a long list. `more` goes to the `MoreButton` below it. */
export function useSome<T>(all: readonly T[], most: number) {
  const [showsAll, setShowsAll] = useState(false);
  return { some: showsAll ? all : all.slice(0, most), more: { count: Math.max(0, all.length - most), showsAll, onToggle: () => setShowsAll(!showsAll) } };
}

export interface Tip {
  x: number;
  bottom: number;
  words: ReactNode;
}

/** Where the words on a mark stand: in the middle above it, inside of the box around it. */
export function tipAbove(mark: Element, box: Element): Omit<Tip, 'words'> {
  const [at, around] = [mark.getBoundingClientRect(), box.getBoundingClientRect()];
  return { x: (at.left + at.width / 2 - around.left) / around.width, bottom: around.bottom - at.top + 6 };
}

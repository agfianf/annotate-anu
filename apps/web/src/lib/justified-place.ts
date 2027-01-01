/** Finds images in the rows of a justified layout by their place. */

import type { LayoutRow } from './justified-layout'

export interface RowPlaces {
  /** Where each row begins, in px from the top of the first one. */
  tops: number[]
  /** The place in the list of the first image of each row. */
  firsts: number[]
}

export function placesOf(rows: readonly LayoutRow[], spacing: number): RowPlaces {
  const tops: number[] = []
  const firsts: number[] = []
  let top = 0
  let first = 0
  for (const row of rows) {
    tops.push(top)
    firsts.push(first)
    top += row.height + spacing
    first += row.images.length
  }
  return { tops, firsts }
}

/** The last place whose start is not past the value. */
export function lastAtOrBefore(starts: readonly number[], value: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (starts[middle] <= value) low = middle
    else high = middle - 1
  }
  return low
}

/** The image nearest to a point, for a drag that also passes gaps and edges. `ratioOf` is width over height. */
export function imageAt(x: number, y: number, rows: readonly LayoutRow[], { tops, firsts }: RowPlaces, spacing: number, ratioOf: (index: number) => number): number {
  if (y < 0) return 0
  const row = lastAtOrBefore(tops, y)
  const { images, height } = rows[row]
  const isBelow = row === rows.length - 1 && y > tops[row] + height
  if (isBelow) return firsts[row] + images.length - 1
  let right = 0
  for (let column = 0; column < images.length; column++) {
    right += height * ratioOf(firsts[row] + column) + spacing
    if (x < right) return firsts[row] + column
  }
  return firsts[row] + images.length - 1
}

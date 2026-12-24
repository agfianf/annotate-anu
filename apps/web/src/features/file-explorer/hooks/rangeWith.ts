import { defaultRangeExtractor, type Range } from '@tanstack/react-virtual'

/** Draws the rows in view and always this one as well, so that the row with the focus is never taken away while scrolling. */
export const rangeWith = (row: number) => (range: Range) => {
  const rows = defaultRangeExtractor(range)
  return row < 0 || row >= range.count || rows.includes(row) ? rows : [...rows, row].sort((a, b) => a - b)
}

/** Where the images of the gallery stand, and what a pointer or a key at a place means. */

export const GAP = 7

export interface Grid {
  columns: number
  /** With the gap below it. */
  rowHeight: number
}

/** Rows of one height, so that nothing moves up or down while thumbnails arrive. The list of files does not say how large its images are. */
export function gridFor(width: number): Grid {
  const columns = Math.max(2, Math.round(width / 260))
  return { columns, rowHeight: Math.round(((width - GAP * (columns - 1)) / columns) * 0.88) + GAP }
}

export const rowCount = (count: number, columns: number) => Math.ceil(count / columns)

/** The row at a height below the top of the first one. Null above and below all rows. */
export function rowAt(y: number, count: number, { columns, rowHeight }: Grid): number | null {
  const row = Math.floor(y / rowHeight)
  return row >= 0 && row < rowCount(count, columns) ? row : null
}

/** The image nearest to a point, for a drag that also passes gaps and edges. `lefts` are the left edges of the images in that row. */
export function indexAt(x: number, y: number, count: number, grid: Grid, leftsOf: (row: number) => readonly number[]): number {
  const row = rowAt(y, count, grid)
  if (row === null) return y < 0 ? 0 : count - 1
  const column = leftsOf(row).filter((left) => left <= x).length - 1
  return Math.min(row * grid.columns + Math.max(column, 0), count - 1)
}

/** The upper half of an image selects it, the lower half opens it, as in Explore. */
export const halfAt = (y: number, { top, height }: { top: number; height: number }): 'select' | 'open' => (y < top + height / 2 ? 'select' : 'open')

/** Where a key moves to from an image, or null for a key that does not move. */
export function moveBy(key: string, index: number, count: number, columns: number, rowsInView: number): number | null {
  const lastRow = rowCount(count, columns) - 1
  const toRow = (row: number) => Math.min(Math.min(Math.max(row, 0), lastRow) * columns + (index % columns), count - 1)
  const row = Math.floor(index / columns)
  switch (key) {
    case 'ArrowRight':
      return Math.min(index + 1, count - 1)
    case 'ArrowLeft':
      return Math.max(index - 1, 0)
    case 'ArrowDown':
      return row === lastRow ? index : toRow(row + 1)
    case 'ArrowUp':
      return row === 0 ? index : toRow(row - 1)
    case 'PageDown':
      return toRow(row + rowsInView)
    case 'PageUp':
      return toRow(row - rowsInView)
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

const EDGE = 56

/** How fast a drag near the top or bottom edge scrolls, in pixels a second. It grows towards the edge and beyond it. */
export function edgeSpeed(y: number, top: number, bottom: number): number {
  const past = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0
  return Math.sign(past) * 900 * Math.min(Math.abs(past) / EDGE, 2.5) ** 2
}

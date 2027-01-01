/** What a pointer at a place means in the galleries of Files and Explore. */

/** The upper half of an image selects it, the lower half opens it. */
export const halfAt = (y: number, { top, height }: { top: number; height: number }): 'select' | 'open' => (y < top + height / 2 ? 'select' : 'open')

const EDGE = 56

/** How fast a drag near the top or bottom edge scrolls, in pixels a second. It grows towards the edge and beyond it. */
export function edgeSpeed(y: number, top: number, bottom: number): number {
  const past = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0
  return Math.sign(past) * 900 * Math.min(Math.abs(past) / EDGE, 2.5) ** 2
}

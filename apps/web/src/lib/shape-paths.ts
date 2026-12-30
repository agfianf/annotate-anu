/** Shapes as SVG paths. All of them run clockwise on the screen, so that many can share one path: with the usual fill rule, two that overlap and run in opposite directions would leave a hole. */

export const boxPath = ({ x_min, y_min, x_max, y_max }: { x_min: number; y_min: number; x_max: number; y_max: number }) => `M${x_min} ${y_min}H${x_max}V${y_max}H${x_min}Z`

/** Twice the area, positive when the points run clockwise on the screen, where y grows downwards. */
const signedArea = (points: readonly [number, number][]) =>
  points.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length]
    return sum + x * nextY - nextX * y
  }, 0)

export function outlinePath(points: readonly [number, number][] | null | undefined): string {
  if (!points?.length) return ''
  const clockwise = signedArea(points) < 0 ? [...points].reverse() : points
  return `M${clockwise.map(([x, y]) => `${x} ${y}`).join('L')}Z`
}

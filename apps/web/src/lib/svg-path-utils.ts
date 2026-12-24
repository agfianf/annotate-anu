/** Moondream gives boxes in shares of the image, and outlines as SVG paths in shares of their box. */

interface Point { x: number; y: number }
interface Box extends Point { width: number; height: number }

/** How many numbers each command takes for one step; its end point is the last two (or the only one for H and V). */
const NUMBERS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }

/** The closed parts of a path as polygons in pixels. Curves become straight lines between their end points. */
export function svgPathToPolygons(path: string, box: Box): Point[][] {
  const parts: Point[][] = []
  let at: Point = { x: 0, y: 0 }
  for (const [, command, rest] of path.matchAll(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi)) {
    const kind = command.toUpperCase()
    const from = command === kind ? () => ({ x: 0, y: 0 }) : () => at
    if (kind === 'Z') {
      at = parts.at(-1)?.[0] ?? at
      continue
    }
    const numbers = (rest.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number)
    const size = NUMBERS[kind]
    for (let i = 0; i + size <= numbers.length; i += size) {
      const [x, y] = numbers.slice(i + size - 2, i + size)
      const origin = from()
      if (kind === 'H') at = { x: origin.x + numbers[i], y: at.y }
      else if (kind === 'V') at = { x: at.x, y: origin.y + numbers[i] }
      else at = { x: origin.x + x, y: origin.y + y }
      // After the first point of an M the others are lines
      if (parts.length === 0 || (kind === 'M' && i === 0)) parts.push([])
      parts.at(-1)!.push(at)
    }
  }
  return parts.map(points => points.map(({ x, y }) => ({ x: box.x + x * box.width, y: box.y + y * box.height })))
}

export function normalizedBboxToPixels(bbox: { x_min: number; y_min: number; x_max: number; y_max: number }, imageWidth: number, imageHeight: number): Box {
  return {
    x: bbox.x_min * imageWidth,
    y: bbox.y_min * imageHeight,
    width: (bbox.x_max - bbox.x_min) * imageWidth,
    height: (bbox.y_max - bbox.y_min) * imageHeight,
  }
}

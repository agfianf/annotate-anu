import type { Annotation } from '../types/annotations'

type Point = { x: number; y: number }

/** An outline that Magic Select drew, and the clicks it came from. */
export interface MagicStep {
  outline: readonly Point[]
  clicks: ReadonlyArray<Point & { isPart: boolean }>
}

const isSame = (a: readonly Point[], b: readonly Point[]) => a.length === b.length && a.every((p, i) => p.x === b[i].x && p.y === b[i].y)

/** Whether a point lies within an outline. */
export function isInside({ x, y }: Point, outline: readonly Point[]): boolean {
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j]
    if (a.y > y !== b.y > y && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** The object to go on with, and the step it is at. It is told by its outline: undoing goes back to the clicks of the outline before, and a shape somebody has changed by hand is left alone. */
export function lastObject(steps: readonly MagicStep[], annotations: readonly Annotation[]): { shape: Annotation & { type: 'polygon' }; step: MagicStep } | null {
  if (steps.length === 0) return null
  for (const shape of annotations) {
    if (shape.type !== 'polygon') continue
    const step = steps.find(({ outline }) => isSame(outline, shape.points))
    if (step) return { shape, step }
  }
  return null
}

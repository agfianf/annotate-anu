/** Answers of Moondream in pixels of the image. */

import type { MoondreamDetectResult, MoondreamSegmentResult } from '../types/byom'
import { mainOutline } from './detections.ts'
import { normalizedBboxToPixels, svgPathToPolygons } from './svg-path-utils.ts'

export type PixelBox = ReturnType<typeof normalizedBboxToPixels>

export interface Outline {
  points: Array<[number, number]>
  box: PixelBox
}

export const boxesIn = ({ objects }: MoondreamDetectResult, width: number, height: number): PixelBox[] =>
  objects.map(box => normalizedBboxToPixels(box, width, height))

/** The outline of the object, or null when none was found. */
export function outlineIn({ path, bbox }: MoondreamSegmentResult, width: number, height: number): Outline | null {
  if (!path || !bbox) return null
  const box = normalizedBboxToPixels(bbox, width, height)
  const points = mainOutline(svgPathToPolygons(path, box).map(part => part.map(({ x, y }): [number, number] => [x, y])))
  return points ? { points, box } : null
}

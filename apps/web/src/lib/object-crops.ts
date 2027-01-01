/** The single objects of a project: what Explore reads of them, and how each one fits into its tile. */

import type { DrawnShape } from './drawn-shapes'

export interface ExploreObject {
  kind: 'box' | 'polygon'
  id: string
  /** The shared image it is on. */
  image_id: string
  filename: string
  label_id: string | null
  label_name: string | null
  label_color: string
  confidence: number | null
  /** In pixels of the image, and null when its size is unknown. */
  width: number | null
  height: number | null
  /** What its picture shows of the image: left, top, right and bottom as shares. */
  frame: [number, number, number, number]
  /** The corners in percent of the picture. */
  outline: [number, number][]
  crop_width: number | null
  crop_height: number | null
  /** Another one as soon as the picture would be another one. */
  crop: string
}

export interface ExploreObjects {
  objects: ExploreObject[]
  total: number
  image_total: number
  page: number
  page_size: number
}

/** Between a picture and the edge of its tile. */
const AROUND = 7
/** An object of a few pixels does not get clearer by being larger. */
const MOST_ENLARGED = 4

/** How large the picture of an object is drawn in a square tile. `natural` is what the picture itself says: the size in the database can be unknown, or from before a camera's turn was applied. */
export function pictureSize({ crop_width, crop_height }: Pick<ExploreObject, 'crop_width' | 'crop_height'>, tile: number, natural?: { width: number; height: number } | null) {
  let [width, height] = [crop_width ?? natural?.width ?? 1, crop_height ?? natural?.height ?? 1]
  if (natural && (natural.width - natural.height) * (width - height) < 0) [width, height] = [height, width]
  const scale = Math.min((tile - 2 * AROUND) / Math.max(width, height), MOST_ENLARGED)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Cuts away everything outside of the outline. */
export const clipOf = ({ outline }: Pick<ExploreObject, 'outline'>) => `polygon(${outline.map(([x, y]) => `${x}% ${y}%`).join(',')})`

/** The longer side, as it is said below a tile. */
export const sizeOf = ({ width, height }: Pick<ExploreObject, 'width' | 'height'>) => (width === null || height === null ? null : `${Math.max(width, height).toLocaleString()} px`)

/** The object where it is on its whole image. */
export function shapeOfObject({ frame: [left, top, right, bottom], outline, label_id, label_name, label_color, confidence }: ExploreObject): DrawnShape {
  const points = outline.map(([x, y]): [number, number] => [left + ((right - left) * x) / 100, top + ((bottom - top) * y) / 100])
  const [across, down] = [points.map(([x]) => x), points.map(([, y]) => y)]
  return {
    labelId: label_id ?? undefined, name: label_name ?? '', color: label_color, confidence, isSuggestion: false, points,
    left: Math.min(...across), top: Math.min(...down), right: Math.max(...across), bottom: Math.max(...down),
  }
}

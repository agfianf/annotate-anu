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

type Cropped = Pick<ExploreObject, 'crop_width' | 'crop_height' | 'outline'>

/** What has to be seen of a picture, as shares of it: all of it, or on black only the object, since what is around it is not drawn. */
const seenOf = ({ outline }: Cropped, isBlack: boolean) =>
  [0, 1].map((side) => {
    const ends = isBlack ? outline.map((point) => point[side] / 100) : [0, 1]
    return { from: Math.min(...ends), to: Math.max(...ends) }
  })

/** A line would get a tile of a few pixels, or one as wide as the window. Only such a shape has black left beside it. */
const [NARROWEST, WIDEST] = [0.4, 2.5]

/** Width over height of a tile that has the shape of what is seen in it. */
export function tileRatioOf(object: Cropped, isBlack: boolean) {
  const [across, down] = seenOf(object, isBlack)
  const [width, height] = [(across.to - across.from) * (object.crop_width ?? 1), (down.to - down.from) * (object.crop_height ?? 1)]
  // A single point has no shape
  return Math.min(Math.max(width / height || 1, NARROWEST), WIDEST)
}

/** Where the picture of an object lies in its tile, so that what is seen of it reaches from edge to edge. On black the picture itself can be larger than the tile. `natural` is what the picture itself says: the size in the database can be unknown, or from before a camera's turn was applied. */
export function placeInTile(object: Cropped, tile: { width: number; height: number }, isBlack: boolean, natural?: { width: number; height: number } | null) {
  let [width, height] = [object.crop_width ?? natural?.width ?? 1, object.crop_height ?? natural?.height ?? 1]
  if (natural && (natural.width - natural.height) * (width - height) < 0) [width, height] = [height, width]
  const [across, down] = seenOf(object, isBlack)
  const scales = [tile.width / ((across.to - across.from) * width || 1), tile.height / ((down.to - down.from) * height || 1)]
  const [small, large] = [Math.min(...scales), Math.max(...scales)]
  // Tiles are whole pixels, so their shape is not quite that of the object. A hair of it goes under the edge then, instead of a line of black beside it.
  const scale = large / small < 1.05 ? large : small
  const drawn = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
  const start = (room: number, length: number, { from, to }: typeof across) => Math.round((room - (from + to) * length) / 2)
  return { left: start(tile.width, drawn.width, across), top: start(tile.height, drawn.height, down), ...drawn }
}

/** The widths of a row of tiles in whole pixels, which end where the row ends. */
export function widthsOf(ratios: readonly number[], height: number, spacing: number) {
  let [exact, drawn] = [0, 0]
  return ratios.map((ratio) => {
    exact += ratio * height
    const width = Math.max(1, Math.round(exact) - drawn)
    drawn += width
    exact += spacing
    drawn += spacing
    return width
  })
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

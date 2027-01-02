/** What the panels about objects and images on the overview say, and how their charts are divided, without anything of the screen. */

import type { LookKind, LookSample, LookShape, OverviewObjects } from './overview-client'
import type { AnnotationBoardData, Bars, Heat, NamedCount } from '@/types/explore-boards'

const sum = (numbers: readonly number[]) => numbers.reduce((total, number) => total + number, 0)

// ---------------------------------------------------------------- what needs a look

interface KindWords {
  title: string
  text: string
  /** It is about whole images and not about single objects. */
  isOfImages?: true
}

export const LOOK_KINDS: Record<LookKind, KindWords> = {
  twice: { title: 'Drawn twice', text: 'Two shapes of one label on the same object.' },
  large: { title: 'Far too large', text: 'Many times the usual size of their label.' },
  speck: { title: 'Specks', text: 'Tiny beside others of their label, often a slip of the hand.' },
  unsure: { title: 'The model was unsure', text: 'Kept from a model that gave them a low confidence.' },
  empty: { title: 'Nothing drawn', text: 'The job is done, but the image has no object.', isOfImages: true },
  bad_image: { title: 'Bad image', text: 'Blurred, too dark, too bright, or the same as another one.', isOfImages: true },
}

const DETAILS: Record<string, string> = { blurred: 'Blurred', dark: 'Too dark', bright: 'Too bright', duplicate: 'Same as another one' }

/** Rounding must not say that two shapes are equal, or that a model knew nothing at all. */
const share = (value: number) => `${value >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(100 * value)))}%`
/** "52" and "6.4": a decimal says something only of a small number. */
const times = (value: number) => (value >= 9.95 ? Math.round(value) : Number(value.toFixed(1))).toLocaleString()

/** What is wrong with a sample. Null when the name of the kind has said it all. */
export function lookCaption(kind: LookKind, { shapes, value, detail, width, height }: LookSample): string | null {
  if (kind === 'empty') return null
  if (kind === 'bad_image') return detail ? (DETAILS[detail] ?? detail) : null
  const label = shapes[0]?.label_name
  const named = (words: string) => [label ?? 'No label', words].filter(Boolean).join(', ')
  if (kind === 'twice') return [label ? `two ${label}` : 'two shapes', value !== null && `${share(value)} the same`].filter(Boolean).join(', ')
  if (kind === 'speck' && shapes[0] && width && height) {
    const [across, down] = [shapes[0].box[2] * width, shapes[0].box[3] * height].map((side) => Math.max(1, Math.round(side)))
    return named(`${across.toLocaleString()} × ${down.toLocaleString()} px`)
  }
  if (value === null) return named('')
  if (kind === 'unsure') return named(`${share(value)} sure`)
  return named(value >= 1 ? `${times(value)} times the usual` : `${value < 0.01 ? 'less than 1%' : share(value)} of the usual`)
}

/** A part of an image, in shares of it. It can reach beyond the image, where nothing is then. */
export interface Cut {
  left: number
  top: number
  width: number
  height: number
}

/** Around a shape, on each side, as a part of the shape. */
const ROOM = 0.3
/** Of the longer side of the image, at least. Less of a small picture would be a few blurred dots. */
const LEAST = 0.1

/** What a tile shows of an image: the shapes with some room around them, and the middle of the image without any. `picture` and `tile` are width over height. */
export function cutOf(shapes: readonly Pick<LookShape, 'box'>[], picture: number, tile: number): Cut {
  // In heights of the image, so that both sides have the same unit
  const inside = Math.min(picture, tile)
  let [width, middleX, middleY] = [inside, picture / 2, 0.5]
  if (shapes.length > 0) {
    const [left, top] = [0, 1].map((side) => Math.min(...shapes.map(({ box }) => box[side])))
    const [right, bottom] = [0, 1].map((side) => Math.max(...shapes.map(({ box }) => box[side] + box[side + 2])))
    const [across, down] = [(right - left) * picture, bottom - top]
    const wanted = Math.max(Math.max(across, down * tile) * (1 + 2 * ROOM), LEAST * Math.max(picture, 1))
    const fits = across <= inside && down <= inside / tile
    width = Math.min(wanted, fits ? inside : Math.max(picture, tile))
    middleX = ((left + right) / 2) * picture
    middleY = (top + bottom) / 2
  }
  const height = width / tile
  const start = (middle: number, length: number, whole: number) => (length >= whole ? (whole - length) / 2 : Math.min(Math.max(middle - length / 2, 0), whole - length))
  return { left: start(middleX, width, picture) / picture, top: start(middleY, height, 1), width: width / picture, height }
}

/** Of a tile, so that a speck is still a box that one can see. */
const SMALLEST = 0.07

/** A box as it is drawn in a cut: around its middle, and never too small to see. */
export function drawnBox([left, top, width, height]: LookShape['box'], cut: Cut) {
  const [across, down] = [Math.max(width, SMALLEST * cut.width), Math.max(height, SMALLEST * cut.height)]
  return { x: left + (width - across) / 2, y: top + (height - down) / 2, width: across, height: down }
}

/** An address holds only so many ids before a server refuses it. */
export const MOST_IN_ADDRESS = 120

// ---------------------------------------------------------------- labels

export type LabelFigure = OverviewObjects['labels'][number]

/** The most frequent first. */
export const byObjects = (labels: readonly LabelFigure[]) => [...labels].sort((one, other) => other.objects - one.objects || one.name.localeCompare(other.name))

/** The most frequent label against the least frequent one. `labels` come sorted, and at least one of them has an object. */
export function labelFinding(labels: readonly LabelFigure[]): string {
  const used = labels.filter(({ objects }) => objects > 0)
  const unused = labels.length - used.length
  const [most, least] = [used[0], used[used.length - 1]]
  if (unused === 1) return `${labels[labels.length - 1].name} has no object yet`
  if (unused > 1) return used.length === 1 ? `Only ${most.name} has objects so far` : `${unused.toLocaleString()} labels have no object yet`
  if (used.length === 1) return `All objects are ${most.name}`
  const ratio = most.objects / least.objects
  if (ratio < 1.15) return 'All labels have about as many objects'
  return `${most.name} has ${times(ratio)} times as many objects as ${least.name}`
}

// ---------------------------------------------------------------- objects on an image

export type PerImage = OverviewObjects['per_image'][number]

/** "4", "1 to 5" or "50 or more". */
export const rangeWords = ({ from, to }: Pick<PerImage, 'from' | 'to'>) => (to === null ? `${from.toLocaleString()} or more` : from === to ? from.toLocaleString() : `${from.toLocaleString()} to ${to.toLocaleString()}`)
/** The same below a bar: "1–5" and "50+". */
export const rangeMark = ({ from, to }: Pick<PerImage, 'from' | 'to'>) => (to === null ? `${from}+` : from === to ? String(from) : `${from}–${to}`)

/** The fewest bars next to each other that have more than half of the images. */
export function perImageFinding(bars: readonly PerImage[]): string {
  const total = sum(bars.map(({ images }) => images))
  for (let length = 1; length <= bars.length; length++) {
    let best: { first: number; images: number } | null = null
    for (let first = 0; first + length <= bars.length; first++) {
      const images = sum(bars.slice(first, first + length).map((bar) => bar.images))
      if (images > (best?.images ?? total / 2)) best = { first, images }
    }
    if (!best) continue
    const range = { from: bars[best.first].from, to: bars[best.first + length - 1].to }
    const noun = range.from === 1 && range.to === 1 ? 'object' : 'objects'
    return `${best.images === total ? 'All' : 'Most'} images have ${range.to === 0 ? 'no' : rangeWords(range)} ${noun}`
  }
  return 'No image has an object yet'
}

/** Names below bars: each, or every second and so on, so that they do not touch. The last one is always there, because it says where the chart ends. `room` is how many letters fit below all of them. */
export function barMarks(names: readonly string[], room: number): { at: number; text: string }[] {
  const longest = Math.max(...names.map((name) => name.length), 1) + 1
  const step = Math.max(1, Math.ceil((longest * names.length) / room))
  return names.flatMap((text, place) => ((names.length - 1 - place) % step === 0 ? [{ at: (place + 0.5) / names.length, text }] : []))
}

// ---------------------------------------------------------------- by people or a model

const TENTHS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']

export const SOURCES = [
  { id: 'people', name: 'People', words: 'drawn by people' },
  { id: 'model', name: 'Model', words: 'drawn by a model' },
  { id: 'imported', name: 'Imported', words: 'imported' },
] as const

export function sourceFinding(by: OverviewObjects['by_source']): string {
  const total = by.people + by.model + by.imported
  const most = SOURCES.reduce((best, source) => (by[source.id] > by[best.id] ? source : best))
  const count = by[most.id]
  if (total === 0) return 'Nothing is annotated yet'
  if (count === total) return `All objects were ${most.words}`
  const part = Math.round((10 * count) / total)
  return part === 10 ? `Nearly all objects were ${most.words}` : `${TENTHS[part]} of ten objects ${part === 1 ? 'was' : 'were'} ${most.words}`
}

// ---------------------------------------------------------------- labels seen together

/** With the names of the labels. One whose label is gone is left out. */
export const namedPairs = ({ pairs, labels }: Pick<OverviewObjects, 'pairs' | 'labels'>) =>
  pairs.flatMap(({ labels: ids, images }) => {
    const [one, other] = ids.map((id) => labels.find((label) => label.id === id))
    return one && other && images > 0 ? [{ id: ids.join(), labels: ids, name: `${one.name} and ${other.name}`, images }] : []
  }).sort((one, other) => other.images - one.images)

// ---------------------------------------------------------------- where objects are

/** All boxes and polygons on one grid. */
export const objectsHeat = ({ box_heat: boxes, polygon_heat: polygons }: Pick<AnnotationBoardData, 'box_heat' | 'polygon_heat'>): Heat => ({
  ...boxes,
  cells: boxes.cells.map((count, cell) => count + polygons.cells[cell]),
  objects: boxes.objects + polygons.objects,
})

const DOWN = ['at the top', '', 'at the bottom']
const ACROSS = ['left', '', 'right']
/** The middle comes first, so that it wins when two are equal. */
const PLACES = [1, 0, 2]

/** Where more than half of what is drawn lies within a quarter of the image, or more than 70% within one half. */
export function placeFinding({ cells, columns, rows }: Heat): string {
  const total = sum(cells)
  if (total === 0) return 'Nothing is annotated yet'
  /** The fullest of these parts of the image, each half as wide or half as high as the image or both, if it has more than `least` of everything. */
  const fullest = (places: { x: number; y: number }[], width: number, height: number, least: number) => {
    const shares = places.map(({ x, y }) => {
      const inside = cells.filter((_, cell) => {
        const [across, down] = [((cell % columns) + 0.5) / columns - x / 4, (Math.floor(cell / columns) + 0.5) / rows - y / 4]
        return across >= 0 && across < width && down >= 0 && down < height
      })
      return { x, y, share: sum(inside) / total }
    })
    const best = shares.reduce((most, one) => (one.share > most.share ? one : most))
    return best.share > least ? best : null
  }
  const say = (where: string) => `Most objects are ${where}`

  const quarter = fullest(PLACES.flatMap((y) => PLACES.map((x) => ({ x, y }))), 0.5, 0.5, 0.5)
  if (quarter) {
    const [down, across] = [DOWN[quarter.y], ACROSS[quarter.x]]
    return say(down ? `${down} ${across}`.trim() : across ? `on the ${across}` : 'in the middle')
  }
  const column = fullest(PLACES.map((x) => ({ x, y: 0 })), 0.5, 1, 0.7)
  if (column) return say(ACROSS[column.x] ? `on the ${ACROSS[column.x]}` : 'in the middle, from top to bottom')
  const row = fullest(PLACES.map((y) => ({ x: 0, y })), 1, 0.5, 0.7)
  if (row) return say(DOWN[row.y] || 'in the middle, from left to right')
  return 'Objects are spread over the whole image'
}

// ---------------------------------------------------------------- images

/** Every `by` bars as one, for a chart with less room. */
export function joinBars({ edges, highs, counts }: Pick<Bars, 'edges' | 'highs' | 'counts'>, by: number) {
  const firsts = counts.map((_, bar) => bar).filter((bar) => bar % by === 0)
  const lastOf = (first: number) => Math.min(first + by, counts.length) - 1
  return {
    edges: [...firsts.map((first) => edges[first]), edges[edges.length - 1]],
    highs: firsts.map((first) => highs[lastOf(first)]),
    counts: firsts.map((first) => sum(counts.slice(first, first + by))),
  }
}

/** The problems of the quality check that this panel tells of, in its order, by what the filter of Explore calls them. */
export const PROBLEMS = [
  { id: 'low_brightness', name: 'Too dark', is: 'too dark' },
  { id: 'high_brightness', name: 'Too bright', is: 'too bright' },
  { id: 'blur', name: 'Blurred', is: 'blurred' },
  { id: 'duplicate', name: 'Same as another', is: 'the same as another' },
] as const

const listed = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}` : words[0])

/** Without the numbers, which stand beside each problem. They would not add up either, because one image can have several. */
export function problemFinding(issues: readonly Pick<NamedCount, 'id' | 'images'>[]): string {
  const found = PROBLEMS.map((problem) => ({ ...problem, images: issues.find(({ id }) => id === problem.id)?.images ?? 0 })).filter(({ images }) => images > 0)
  if (found.length === 0) return `No image is ${listed(PROBLEMS.map(({ is }) => is))}`
  const words = listed(found.map(({ is }) => is))
  return found.length === 1 && found[0].images === 1 ? `One image is ${words}` : `Some images are ${words}`
}

const percentWords = (part: number, total: number) => `${Math.min(99, Math.max(1, Math.round((100 * part) / total)))}%`

/** `tags` come sorted, the most frequent first. */
export function tagFinding(tags: readonly Pick<NamedCount, 'name' | 'images'>[], images: number): string {
  const [most] = tags
  return most.images === images ? `Every image has the tag ${most.name}` : `${percentWords(most.images, images)} of the images have the tag ${most.name}`
}

interface ImageSize {
  width: number
  height: number
  images: number
}

export const sizeName = ({ width, height }: ImageSize) => `${width} × ${height}`

/** The most common sizes, and how many images have another one. */
export function imageSizes({ points, total }: { points: number[][]; total: number }, most: number): { sizes: ImageSize[]; others: number } {
  const sizes = points.map(([width, height, images]) => ({ width, height, images })).sort((one, other) => other.images - one.images).slice(0, most)
  return { sizes, others: total - sum(sizes.map(({ images }) => images)) }
}

export function sizeFinding([first]: readonly ImageSize[], total: number): string {
  if (first.images === total) return `All images are ${sizeName(first)}`
  if (first.images / total >= 0.95) return `Nearly all images are ${sizeName(first)}`
  return first.images === 1 ? 'Every image has a size of its own' : `${percentWords(first.images, total)} of the images are ${sizeName(first)}`
}

/** A member who was given only some tasks may not see figures of the whole project, and not Explore either. */
export const isRefused = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 403

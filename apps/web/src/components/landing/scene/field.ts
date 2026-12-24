/**
 * Where every photo of the landing page is: floating around the words, or in the rows of the grid. Plain numbers and
 * no three.js, so that it can be tested on its own. Everything is in pixels of the stage, from its top left corner.
 */

export interface Box { left: number; top: number; width: number; height: number }

/** A photo as it shows on the screen: its middle, its size, how far away it is, and how it is turned (in radians). */
export interface Place {
  x: number
  y: number
  width: number
  height: number
  /** Above 0 is towards the viewer. It does not change where a photo shows, only how it moves and how it is tilted. */
  z: number
  tip: number
  lean: number
  turn: number
}

export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

/** The same "random" numbers on every visit, so that the page that was tuned is the page that is shown. */
export function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** No photo floats behind the bar on top, so that its links stay easy to read. */
export const BAR = 76

/** Spots for the photos in front, as shares of half the stage from its middle. Few photos get more room each. */
type Spots = Array<[most: number, size: number, spots: Array<[number, number]>]>
const WIDE: Spots = [
  [2, 1.32, [[-0.7, -0.04], [0.71, 0.08]]],
  [4, 1.22, [[-0.72, -0.4], [0.74, -0.36], [0.68, 0.54], [-0.66, 0.6]]],
  [99, 1, [
    [-0.76, -0.5], [0.71, -0.51], [-0.6, 0.68], [0.6, 0.72], [0.81, 0.1], [-0.83, 0.07], [0, 0.88], [-0.02, -0.74],
    [0.34, -0.7], [-0.35, -0.72], [0.31, 0.88], [-0.29, 0.9],
  ]],
]
const TALL: Spots = [
  [2, 1.35, [[-0.42, -0.66], [0.4, 0.72]]],
  [4, 1.1, [[-0.56, -0.68], [0.6, -0.62], [0.52, 0.64], [-0.56, 0.74]]],
  [99, 0.95, [[-0.62, -0.7], [0.6, -0.64], [-0.62, 0.66], [0.6, 0.6], [0.16, 0.86], [-0.96, 0.94], [0.98, 0.93]]],
]

const over = (a: Box, b: Box, room = 0) =>
  a.left < b.left + b.width + room && b.left < a.left + a.width + room && a.top < b.top + b.height + room && b.top < a.top + a.height + room

const around = ({ x, y, width, height }: Pick<Place, 'x' | 'y' | 'width' | 'height'>): Box => ({ left: x - width / 2, top: y - height / 2, width, height })

/** How much of a photo is inside the stage, from 0 to 1. */
export const seen = (place: Place, stage: { width: number; height: number }) => {
  const { left, top, width, height } = around(place)
  const across = Math.min(left + width, stage.width) - Math.max(left, 0)
  const down = Math.min(top + height, stage.height) - Math.max(top, 0)
  return (Math.max(0, across) * Math.max(0, down)) / (width * height)
}

export const isTall = (stage: { width: number; height: number }) => stage.width < stage.height * 0.85

/** The width of a photo in front, before it is made larger or smaller for how many there are. */
const measure = (stage: { width: number; height: number }) =>
  isTall(stage) ? clamp(stage.width * 0.38, 104, 330) : clamp(Math.min(stage.width * 0.185, stage.height * 0.31), 96, 500)

/** Photos of different shapes get the same area, so that a tall one does not look twice as important. */
const sized = (width: number, ratio: number) => {
  const area = (width * width) / 1.5
  return { width: Math.sqrt(area * ratio), height: Math.sqrt(area / ratio) }
}

/** How much of a photo others cover, from 0 to 1. */
const covered = (place: Place, others: Place[]) => others.reduce((sum, other) => {
  const across = Math.min(place.x + place.width / 2, other.x + other.width / 2) - Math.max(place.x - place.width / 2, other.x - other.width / 2)
  const down = Math.min(place.y + place.height / 2, other.y + other.height / 2) - Math.max(place.y - place.height / 2, other.y - other.height / 2)
  return sum + (Math.max(0, across) * Math.max(0, down)) / (place.width * place.height)
}, 0)

/**
 * The photos that answer to the word, large and in front, in a ring around the words. On a small screen there is not
 * room for all of them: a photo without a place gets null.
 */
export function inFront(stage: { width: number; height: number }, words: Box, ratios: number[]): Array<Place | null> {
  const [, size, spots] = (isTall(stage) ? TALL : WIDE).find(([most]) => ratios.length <= most)!
  const base = measure(stage) * size
  const random = seeded(11)
  const keep: Box = { left: words.left - 26, top: words.top - 18, width: words.width + 52, height: words.height + 36 }
  const done: Place[] = []
  return ratios.map((ratio, i) => {
    if (i >= spots.length) return null
    const [u, v] = spots[i]
    const full = sized(base, ratio)
    const place: Place = {
      x: (stage.width / 2) * (1 + u), y: (stage.height / 2) * (1 + v), ...full,
      z: 40 + random() * 110,
      tip: v * 0.16 + (random() - 0.5) * 0.08,
      lean: u * -0.3 + (random() - 0.5) * 0.1,
      turn: (u < 0 ? 1 : -1) * (0.045 + random() * 0.07),
    }
    // A turned photo needs a little more room than its own size.
    const room = { width: full.width * 1.04, height: full.height * 1.1 }
    // Where it is wanted, or else beside, above or below the words. Above them it has to fit under the bar.
    const scales = [1, 1, 1, 1, clamp((keep.top - BAR) / room.height, 0.01)]
    const spotsToTry: Array<[number, number]> = [
      [place.x, place.y],
      [keep.left - room.width / 2, place.y],
      [keep.left + keep.width + room.width / 2, place.y],
      [place.x, keep.top + keep.height + room.height / 2],
      [place.x, keep.top - (room.height * scales[4]) / 2],
    ]
    let best: Place | null = null
    let most = 0
    spotsToTry.forEach(([x, y], way) => {
      const scale = scales[way]
      if (scale < 0.6) return
      const high = room.height * scale
      const tried: Place = { ...place, x, y: Math.max(y, BAR + high / 2), width: full.width * scale, height: full.height * scale }
      if (over(around({ ...tried, width: room.width * scale - 0.02, height: high - 0.02 }), keep)) return
      const moved = Math.hypot(tried.x - place.x, tried.y - place.y) / Math.hypot(stage.width, stage.height)
      const visible = seen(tried, stage)
      const hidden = covered(tried, done)
      if (visible < 0.4 || hidden > 0.3) return
      const worth = visible * scale - hidden * 1.5 - moved
      if (!best || worth > most) {
        most = worth
        best = tried
      }
    })
    if (best) done.push(best)
    return best
  })
}

/** Where every photo floats while nobody asks for it: small, far away, and spread evenly around the words. */
export function farAway(stage: { width: number; height: number }, words: Box, ratios: number[], seed = 5): Place[] {
  const random = seeded(seed)
  const base = measure(stage)
  const done: Place[] = []
  const keep: Box = { left: words.left - 12, top: words.top - 12, width: words.width + 24, height: words.height + 24 }
  ratios.forEach(ratio => {
    const size = sized(base * (0.36 + random() * 0.16), ratio)
    let best: Place | null = null
    let most = -Infinity
    for (let i = 0; i < 70; i++) {
      const place = { x: (random() * 1.1 - 0.05) * stage.width, y: BAR + size.height / 2 + random() * (stage.height - BAR), ...size }
      if (over(around(place), keep)) continue
      const nearest = Math.min(...done.map(other => Math.hypot(other.x - place.x, (other.y - place.y) * 1.25)), base * 2)
      if (nearest > most) {
        most = nearest
        best = { ...place, z: -420 - random() * 900, tip: (random() - 0.5) * 0.5, lean: (random() - 0.5) * 0.6, turn: (random() - 0.5) * 0.34 }
      }
    }
    // With no room left beside the words it waits outside the stage.
    done.push(best ?? { x: -size.width, y: stage.height / 2, ...size, z: -900, tip: 0, lean: 0, turn: 0 })
  })
  return done
}

/** Whether a photo far away is mostly behind one in front. */
export const isBehind = (far: Place, front: Array<Place | null>) =>
  front.some(place => !!place && Math.abs(place.x - far.x) < place.width * 0.62 && Math.abs(place.y - far.y) < place.height * 0.7)

/**
 * Rows of equal height, each as wide as the box, as in the Explore grid. The photos that fit the filter come first and
 * are larger; the rest follow below. Without a filter all are equal.
 */
export function inRows(box: Box, ratios: number[], fits: number[] | null): Place[] {
  const places: Place[] = []
  const gap = clamp(box.width * 0.011, 6, 18)
  const high = clamp(box.width * 0.2, 84, 330)
  let top = box.top
  const add = (photos: number[], height: number) => {
    // As many rows as come closest to the wanted height, with about the same in each, so that none is left half empty.
    const total = photos.reduce((sum, photo) => sum + ratios[photo], 0)
    const count = Math.min(photos.length, Math.max(1, Math.round((total * height) / box.width)))
    let next = 0
    let passed = 0
    for (let n = 1; n <= count; n++) {
      const row: number[] = []
      while (next < photos.length && (row.length === 0 || n === count || passed + ratios[photos[next]] / 2 <= (total * n) / count)) {
        row.push(photos[next])
        passed += ratios[photos[next++]]
      }
      const wide = row.reduce((sum, photo) => sum + ratios[photo], 0)
      const tall = Math.min(height * 1.7, (box.width - gap * (row.length - 1)) / wide)
      let left = box.left
      for (const photo of row) {
        const width = tall * ratios[photo]
        places[photo] = { x: left + width / 2, y: top + tall / 2, width, height: tall, z: 0, tip: 0, lean: 0, turn: 0 }
        left += width + gap
      }
      top += tall + gap
    }
  }
  const all = ratios.map((_, photo) => photo)
  if (!fits) add(all, high * 0.78)
  else {
    add(fits, high)
    add(all.filter(photo => !fits.includes(photo)), high * 0.6)
  }
  return places
}

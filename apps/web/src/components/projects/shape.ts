/** Which abstract picture stands for a project. It follows from the number of the project alone, so everybody sees the same one everywhere. */

/** `turn` goes round, `float` goes up and down a little. */
export type Motion = 'turn' | 'float'

export interface Shape {
  pattern: PatternName
  /** The color behind everything. */
  ground: string
  /** The inside of an SVG of 48 by 48. It holds only numbers and colors from this file. */
  back: string
  /** The part that moves, in an SVG of its own: the browser can then move it without drawing it again, and there are many cards. */
  front: string
  motion: Motion
  /** Seconds for one turn, or once up and down. */
  duration: number
  isReversed: boolean
}

/** A light ground, two colors that go together, and a dark one. */
type Palette = [light: string, main: string, second: string, dark: string]

const DARK_MAIN = '#3a3e4a'

const PALETTES: Palette[] = [
  ['#e3eaff', '#2b5cff', '#8fb0ff', '#0f1c4a'],
  ['#ffe9e2', '#ff6b4a', '#ffb199', '#7d2414'],
  ['#efe8ff', '#7c4dff', '#bda3ff', '#2e1570'],
  ['#fff1cc', '#f2a100', '#ffcf5c', '#6e3d00'],
  ['#def3ff', '#0a94d6', '#8fd7fb', '#063c5c'],
  ['#ffe4ee', '#e93578', '#ffa3c2', '#6b1037'],
  ['#e8edff', '#2b5cff', '#ffc23d', '#12215c'],
  ['#ffe8d6', '#f2542d', '#f7a823', '#562c6b'],
  ['#e9eaee', DARK_MAIN, '#ff7a59', '#1b1d24'],
  ['#dcf0f5', '#11829c', '#7cc7d8', '#0a3844'],
  ['#f3e6ff', '#a92ecb', '#ff8fb3', '#2a2f8f'],
  ['#fff0e8', '#ff7a59', '#2f8fb0', '#0d3a4d'],
]

interface Colors {
  ground: string
  a: string
  b: string
  c: string
}

interface Drawing {
  back: string
  front: string
  motion: Motion
}

type Random = () => number

const n = (value: number) => String(Math.round(value * 100) / 100)
const circle = (x: number, y: number, r: number, fill: string) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"/>`
const ring = (x: number, y: number, r: number, width: number, stroke: string) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="none" stroke="${stroke}" stroke-width="${n(width)}"/>`
const path = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`
const turned = (degrees: number, inside: string) => `<g transform="rotate(${n(degrees)} 24 24)">${inside}</g>`
const times = (count: number, draw: (index: number) => string) => Array.from({ length: count }, (_, index) => draw(index)).join('')
const whole = (random: Random, from: number, to: number) => from + Math.floor(random() * (to - from + 1))
const oneOf = <T>(random: Random, values: readonly T[]): T => values[Math.floor(random() * values.length)]

const PATTERNS = {
  flower(random, { a, b, c }) {
    const petals = whole(random, 5, 8)
    const width = 58 / petals
    return {
      back: circle(24, 24, 20, b),
      front: times(petals, (index) => turned((360 / petals) * index, `<ellipse cx="24" cy="13" rx="${n(width / 1.7)}" ry="10" fill="${a}"/>`)) + circle(24, 24, 5.5, c),
      motion: 'turn',
    }
  },
  rainbow(random, { a, b, c, ground }) {
    const angle = whole(random, 0, 3) * 90
    const order = random() < 0.5 ? [a, b, c, ground, a] : [c, a, ground, b, a]
    return {
      back: turned(angle, order.map((color, index) => circle(0, 48, 46 - index * 8.5, color)).join('')),
      front: turned(angle, circle(38, 11, 5, c)),
      motion: 'float',
    }
  },
  tiles(random, { a, b, c }) {
    const corners = [[0, 0], [16, 0], [16, 16], [0, 16]]
    return {
      back: times(9, (index) => {
        const [x, y] = [(index % 3) * 16, Math.floor(index / 3) * 16]
        const [cx, cy] = oneOf(random, corners)
        const [fx, fy] = [16 - cx, 16 - cy]
        // A quarter of a circle around one corner of the square
        const quarter = `M${x + cx} ${y + cy}L${x + fx} ${y + cy}A16 16 0 0 ${(cx === 0) === (cy === 0) ? 1 : 0} ${x + cx} ${y + fy}Z`
        return path(quarter, oneOf(random, [a, a, b, b, c]))
      }),
      front: circle(whole(random, 0, 2) * 16 + 8, whole(random, 0, 2) * 16 + 8, 3.5, c),
      motion: 'float',
    }
  },
  waves(random, { a, b, c }) {
    const wave = (y: number, height: number, shift: number) => `M-24 ${n(y)}q6 ${-height} 12 0t12 0t12 0t12 0t12 0t12 0t12 0V60H-24Z`.replace('M-24', `M${n(-24 + shift)}`)
    const start = 19 + random() * 5
    return {
      back: circle(whole(random, 13, 35), 14, 7, b) + path(wave(start, 6, random() * 12), b),
      front: path(wave(start + 8, 6, random() * 12), a) + path(wave(start + 17, 5, random() * 12), c),
      motion: 'float',
    }
  },
  peaks(random, { a, b, c }) {
    const top = whole(random, 15, 31)
    return {
      back: path(`M-6 50L${top} ${whole(random, 13, 18)}L54 50Z`, a) + path(`M-8 50L${top - 14} 27L${top + 4} 50Z`, c) + path(`M${top} 50L${top + 15} 29L58 50Z`, c),
      front: circle(top < 23 ? 37 : 11, 12, 6, b),
      motion: 'float',
    }
  },
  cubes(random, { a, b, c }) {
    const cube = (x: number, y: number, s: number) => {
      const [w, h] = [s * 0.866, s / 2]
      return (
        path(`M${n(x)} ${n(y - s)}L${n(x + w)} ${n(y - h)}L${n(x)} ${n(y)}L${n(x - w)} ${n(y - h)}Z`, b) +
        path(`M${n(x - w)} ${n(y - h)}L${n(x)} ${n(y)}V${n(y + s)}L${n(x - w)} ${n(y + h)}Z`, a) +
        path(`M${n(x + w)} ${n(y - h)}L${n(x)} ${n(y)}V${n(y + s)}L${n(x + w)} ${n(y + h)}Z`, c)
      )
    }
    const s = oneOf(random, [11, 12.5])
    const w = s * 0.866
    return { back: cube(24 - w, 24 + s * 0.75, s) + cube(24 + w, 24 + s * 0.75, s), front: cube(24, 24 - s * 0.75, s), motion: 'float' }
  },
  orbits(random, { a, b, c }) {
    const [inner, outer] = [11, 19]
    const at = (r: number, degrees: number, size: number, color: string) => circle(24 + r * Math.cos((degrees * Math.PI) / 180), 24 + r * Math.sin((degrees * Math.PI) / 180), size, color)
    const first = random() * 360
    return {
      back: ring(24, 24, outer, 1.5, b) + ring(24, 24, inner, 1.5, b) + circle(24, 24, 6, a),
      front: at(outer, first, 4.2, c) + at(outer, first + 140 + random() * 60, 2.8, a) + at(inner, first + 60 + random() * 90, 3, c),
      motion: 'turn',
    }
  },
  dots(random, { a, b, c }) {
    const [fx, fy] = [random() * 48, random() * 48]
    const picked = whole(random, 6, 18)
    return {
      back: times(25, (index) => {
        const [x, y] = [6 + (index % 5) * 9, 6 + Math.floor(index / 5) * 9]
        const near = 1 - Math.min(1, Math.hypot(x - fx, y - fy) / 46)
        return index === picked ? '' : circle(x, y, 1.3 + near * 3.4, near > 0.5 ? a : b)
      }),
      front: circle(6 + (picked % 5) * 9, 6 + Math.floor(picked / 5) * 9, 5, c),
      motion: 'float',
    }
  },
  stripes(random, { a, b, c }) {
    const angle = oneOf(random, [-45, 45, 0, 90, 30])
    // The halves of a circle, cut into bars that do not meet
    const bar = (x: number) => {
      const half = Math.sqrt(19 ** 2 - Math.max(Math.abs(x - 24), Math.abs(x + 4.5 - 24)) ** 2)
      return `<rect x="${n(x)}" y="${n(24 - half)}" width="4.5" height="${n(half * 2)}" rx="2.25" fill="${x < 24 ? a : c}"/>`
    }
    return { back: circle(24, 24, 22, b), front: turned(angle, [7, 13, 19, 25, 31, 37].map((x) => bar(x - 0.25)).join('')), motion: 'turn' }
  },
  overlap(random, { a, b, c }) {
    const count = whole(random, 3, 5)
    return {
      back: circle(24, 24, 21, b),
      front: times(count, (index) => turned((360 / count) * index, `<circle cx="24" cy="${n(24 - 9)}" r="11" fill="${index % 2 ? c : a}" fill-opacity="0.62"/>`)),
      motion: 'turn',
    }
  },
  pinwheel(random, { a, b, c }) {
    const blades = oneOf(random, [3, 4, 5, 6])
    return {
      back: ring(24, 24, 20, 3, b),
      front: times(blades, (index) => turned((360 / blades) * index, path('M24 24V6A9 9 0 0 1 24 24Z', index % 2 && blades % 2 === 0 ? c : a))) + circle(24, 24, 2.6, c),
      motion: 'turn',
    }
  },
  mosaic(random, { a, b, c }) {
    return {
      back: times(16, (index) => {
        const [x, y] = [(index % 4) * 12, Math.floor(index / 4) * 12]
        const half = oneOf(random, [`M${x} ${y}h12v12Z`, `M${x} ${y}v12h12Z`, `M${x + 12} ${y}v12h-12Z`, `M${x} ${y}h12l-12 12Z`])
        return random() < 0.16 ? '' : path(half, oneOf(random, [a, a, b, b, c]))
      }),
      front: path(`M24 15L33 24L24 33L15 24Z`, c),
      motion: 'float',
    }
  },
  burst(random, { a, b, c }) {
    const rays = whole(random, 7, 12)
    const inner = 9 + random() * 4
    const points = Array.from({ length: rays * 2 }, (_, index) => {
      const [r, angle] = [index % 2 ? inner : 21, (Math.PI * index) / rays]
      return `${n(24 + r * Math.cos(angle))} ${n(24 + r * Math.sin(angle))}`
    })
    return { back: turned(180 / rays, path(`M${points.join('L')}Z`, b)), front: path(`M${points.join('L')}Z`, a) + circle(24, 24, inner * 0.55, c), motion: 'turn' }
  },
} satisfies Record<string, (random: Random, colors: Colors) => Drawing>

export type PatternName = keyof typeof PATTERNS
export const PATTERN_NAMES = Object.keys(PATTERNS) as PatternName[]

/** Even numbers from 0 to 1 that are the same for the same seed (mulberry32). */
function randomOf(seed: number): Random {
  let state = Math.imul(seed, 0x9e3779b1)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

/** The color that stands out in the picture of a project. On a dark page a dark one gives way to the second. */
export const colorsOf = (id: number) => {
  const [, main, second] = PALETTES[(id * 7) % PALETTES.length]
  return { light: main, dark: main === DARK_MAIN ? second : main }
}

export function shapeOf(id: number): Shape {
  const random = randomOf(id)
  // Counted through instead of drawn, so that projects made one after another differ in both.
  const pattern = PATTERN_NAMES[(id * 5) % PATTERN_NAMES.length]
  const [light, main, second, dark] = PALETTES[(id * 7) % PALETTES.length]
  const isDark = random() < 0.3
  const colors = isDark ? { ground: dark, a: second, b: main, c: light } : { ground: light, a: main, b: second, c: dark }
  const drawing: Drawing = PATTERNS[pattern](random, colors)
  return { pattern, ground: colors.ground, ...drawing, duration: Math.round(drawing.motion === 'turn' ? 24 + random() * 16 : 5 + random() * 3), isReversed: random() < 0.5 }
}

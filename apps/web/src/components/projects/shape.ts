/** Which abstract shape stands for a project. It follows from the number of the project alone, so everybody sees the same one everywhere. */

export interface Plane {
  /** A `clip-path`. */
  outline: string
  color: string
  opacity: number
  /** The point it turns around. Off its middle, so that the planes keep crossing in new ways. */
  origin: string
  /** How far it is turned at the start, in degrees. */
  angle: number
}

export interface Shape {
  /** From the back to the front. Only the front one moves: every moving one costs the browser time in each frame, and there are many cards. */
  planes: Plane[]
  /** Seconds for one turn. */
  duration: number
  isReversed: boolean
}

const OUTLINES = [
  'polygon(50% 4%, 96% 88%, 4% 88%)',
  'polygon(14% 14%, 86% 14%, 86% 86%, 14% 86%)',
  'polygon(50% 0, 93% 25%, 93% 75%, 50% 100%, 7% 75%, 7% 25%)',
  'polygon(50% 0, 78% 50%, 50% 100%, 22% 50%)',
  'polygon(0 30%, 100% 12%, 82% 88%)',
  'ellipse(48% 22%)',
]
/** Only behind the others: nobody sees a circle turn. */
const CIRCLE = 'circle(38%)'

/** All of the blue of the brand, and its neighbours. */
const FRONTS = ['var(--color-brand-400)', 'var(--color-sky-400)', 'var(--color-indigo-400)', 'var(--color-brand-600)']

/** Even numbers from 0 to 1 that are the same for the same seed (mulberry32). */
function randomOf(seed: number) {
  let state = Math.imul(seed, 0x9e3779b1)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

export function shapeOf(id: number): Shape {
  const random = randomOf(id)
  const outlines = [...OUTLINES]
  // Taken out, so that no outline comes twice.
  const pick = () => outlines.splice(Math.floor(random() * outlines.length), 1)[0]
  const front = pick()
  outlines.push(CIRCLE)
  const colors = ['var(--color-brand-500)', 'var(--color-brand-400)', FRONTS[Math.floor(random() * FRONTS.length)]]
  const planes = [pick(), pick(), front].map((outline, index) => ({
    outline,
    color: colors[index],
    opacity: [0.3, 0.45, 0.75][index],
    origin: `${Math.round(34 + random() * 32)}% ${Math.round(34 + random() * 32)}%`,
    angle: Math.round(random() * 360),
  }))
  return { planes, duration: Math.round(14 + random() * 10), isReversed: random() < 0.5 }
}

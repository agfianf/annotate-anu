/** The two symbols of the logo as strokes in a square of 1080, and as a distance field the crystal can look up. */

export interface Stroke { d: string; width: number }

/** The bounding box with its handles, on the left face. The first group carries the accent colour, the second does not. */
export const BOX: [Stroke[], Stroke[]] = [
  [
    { d: 'M250 350V250H350 M730 250H830V350 M830 730V830H730 M350 830H250V730', width: 26 },
    { d: 'M318 318H762V762H318Z', width: 26 },
  ],
  [
    { d: 'M428 404H652 M676 428V652 M652 676H428 M404 652V428', width: 21 },
    { d: 'M380 380H428V428H380Z M652 380H700V428H652Z M652 652H700V700H652Z M380 652H428V700H380Z', width: 19 },
  ],
]

/** The brain, on the right face. */
export const BRAIN: [Stroke[], Stroke[]] = [
  [
    { d: 'M381 348C390 318 415 300 445 300C480 300 508 328 508 362V698C508 732 480 758 447 758C412 758 383 732 383 700C383 668 412 642 450 642', width: 22 },
    { d: 'M303 455C282 412 303 351 375 351C420 351 450 375 451 412', width: 22 },
    { d: 'M506 511H465C420 511 380 485 374 449C330 440 256 455 256 527C256 580 305 612 380 604', width: 22 },
    { d: 'M303 602C280 650 312 706 378 706', width: 22 },
  ],
  [
    { d: 'M674 348C664 316 638 300 610 300C575 300 546 328 546 362V698C546 732 575 758 610 758C645 758 674 730 674 698C674 668 650 640 608 636C608 610 585 590 548 591', width: 22 },
    { d: 'M605 412C606 375 635 351 676 351C725 351 758 385 758 427C758 470 722 502 675 502C630 502 598 482 592 455H548', width: 22 },
    { d: 'M755 458C780 470 798 495 798 527C798 560 780 585 756 598', width: 22 },
    { d: 'M674 558C725 560 758 590 758 632C758 672 728 704 680 706', width: 22 },
  ],
]

/** Below about 64 pixels the fine lines run together, so the small logo has the same two symbols with fewer and heavier ones. */
export const SMALL_BOX: [Stroke[], Stroke[]] = [
  [{ d: 'M318 318H762V762H318Z', width: 62 }],
  [{ d: 'M270 270H366V366H270Z M714 270H810V366H714Z M714 714H810V810H714Z M270 714H366V810H270Z', width: 60 }],
]
export const SMALL_BRAIN: [Stroke[], Stroke[]] = [
  [{ d: 'M500 340C500 300 470 285 440 290C400 296 385 325 380 352C330 352 295 395 303 450C255 480 250 560 303 600C290 660 330 705 380 706C395 745 425 765 455 758C485 752 500 728 500 700Z M500 520H440C410 520 392 500 385 470', width: 50 }],
  [{ d: 'M560 340C560 300 590 285 620 290C660 296 675 325 680 352C730 352 765 395 757 450C805 480 810 560 757 600C770 660 730 705 680 706C665 745 635 765 605 758C575 752 560 728 560 700Z M675 580C668 552 645 535 612 535', width: 50 }],
]

/** The middle of the brain is not the middle of its square, and both symbols read better a little larger. */
export const PLACE = { box: { x: 540, y: 540, grow: 1.12 }, brain: { x: 527, y: 529, grow: 1.3 } }

const FAR = 1e20

/** Squared distance to the nearest set pixel, one line at a time (Felzenszwalb and Huttenlocher). */
function sweep(grid: Float64Array, offset: number, stride: number, n: number, f: Float64Array, v: Uint16Array, z: Float64Array) {
  v[0] = 0
  z[0] = -FAR
  z[1] = FAR
  f[0] = grid[offset]
  for (let q = 1, k = 0; q < n; q++) {
    let s: number
    f[q] = grid[offset + q * stride]
    do {
      const r = v[k]
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2
    } while (s <= z[k] && --k > -1)
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = FAR
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const r = v[k]
    grid[offset + q * stride] = f[r] + (q - r) * (q - r)
  }
}

function distances(alpha: Uint8ClampedArray, size: number) {
  const outer = new Float64Array(size * size)
  const inner = new Float64Array(size * size)
  for (let i = 0; i < size * size; i++) {
    const a = alpha[i * 4 + 3] / 255
    outer[i] = a === 1 ? 0 : a === 0 ? FAR : Math.max(0, 0.5 - a) ** 2
    inner[i] = a === 1 ? FAR : a === 0 ? 0 : Math.max(0, a - 0.5) ** 2
  }
  const f = new Float64Array(size), z = new Float64Array(size + 1), v = new Uint16Array(size)
  for (const grid of [outer, inner]) {
    for (let x = 0; x < size; x++) sweep(grid, x, size, size, f, v, z)
    for (let y = 0; y < size; y++) sweep(grid, y * size, 1, size, f, v, z)
  }
  return outer.map((d, i) => Math.sqrt(d) - Math.sqrt(inner[i]))
}

/** How far a value of the field reaches, in parts of a face. */
export const REACH = 0.06

/** Red and green: the two groups of the box. Blue and alpha: those of the brain. 0.5 is on the line, more is inside. */
export function symbolField(size = 384, heavier = 1, small = false): Uint8Array<ArrayBuffer> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  const out = new Uint8Array(size * size * 4)
  const box = small ? SMALL_BOX : BOX, brain = small ? SMALL_BRAIN : BRAIN
  const groups = [[box[0], PLACE.box], [box[1], PLACE.box], [brain[0], PLACE.brain], [brain[1], PLACE.brain]] as const
  groups.forEach(([strokes, place], channel) => {
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, size, size)
    const k = (size / 1080) * place.grow
    context.setTransform(k, 0, 0, k, size / 2 - place.x * k, size / 2 - place.y * k)
    context.lineCap = channel < 2 ? 'butt' : 'round'
    context.lineJoin = channel < 2 ? 'miter' : 'round'
    for (const stroke of strokes) {
      context.lineWidth = stroke.width * heavier
      context.stroke(new Path2D(stroke.d))
    }
    const field = distances(context.getImageData(0, 0, size, size).data, size)
    for (let i = 0; i < field.length; i++) out[i * 4 + channel] = Math.max(0, Math.min(255, Math.round((0.5 - field[i] / size / REACH / 2) * 255)))
  })
  return out
}

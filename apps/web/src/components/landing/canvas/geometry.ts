/** The sums behind the small canvas on the landing page. Points are x and y after each other, in pixels of the photo. */

export interface View { x: number; y: number; width: number }

export const boundsOf = (points: number[]) => {
  const xs = points.filter((_, i) => i % 2 === 0)
  const ys = points.filter((_, i) => i % 2 === 1)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
}

export const moveCorner = (points: number[], corner: number, x: number, y: number) =>
  points.map((value, i) => (i === corner * 2 ? x : i === corner * 2 + 1 ? y : value))

/** Pulls a few corners off the outline, away from its middle. Says which. */
export function loosen(points: number[], photo: { width: number; height: number }): { points: number[]; loose: number[] } {
  const corners = points.length / 2
  const { left, top, width, height } = boundsOf(points)
  const middle = { x: left + width / 2, y: top + height / 2 }
  const far = Math.min(Math.max(width, height) * 0.2, 90)
  const on = (value: number, most: number) => Math.round(Math.min(most - 8, Math.max(8, value)))
  const pulled = (corner: number) => {
    const x = points[corner * 2]
    const y = points[corner * 2 + 1]
    const away = Math.hypot(x - middle.x, y - middle.y) || 1
    const to = { x: on(x + ((x - middle.x) / away) * far, photo.width), y: on(y + ((y - middle.y) / away) * far, photo.height) }
    return { ...to, by: Math.hypot(to.x - x, to.y - y) }
  }
  const loose: number[] = []
  let moved = points
  for (const share of [0.12, 0.47, 0.8]) {
    // At the edge of the photo there is no room to pull a corner away; then the next one with room is taken.
    let corner = Math.floor(corners * share)
    for (let tries = 0; tries < corners && (loose.includes(corner) || pulled(corner).by < far * 0.6); tries++) corner = (corner + 1) % corners
    const { x, y } = pulled(corner)
    loose.push(corner)
    moved = moveCorner(moved, corner, x, y)
  }
  return { points: moved, loose }
}

/** Keeps the view on the photo, and not further away than the whole photo. The view is `ratio` times as wide as high. */
export function keepIn(view: View, photo: { width: number; height: number }, ratio: number): View {
  const most = Math.min(photo.width, photo.height * ratio)
  const width = Math.min(most, Math.max(photo.width / 14, view.width))
  const height = width / ratio
  return {
    width,
    x: Math.min(photo.width - width, Math.max(0, view.x)),
    y: Math.min(photo.height - height, Math.max(0, view.y)),
  }
}

/** The view with everything in it, as the photo arrives. */
export const wholeView = (photo: { width: number; height: number }, ratio: number): View => {
  const { width } = keepIn({ x: 0, y: 0, width: Infinity }, photo, ratio)
  return { width, x: (photo.width - width) / 2, y: (photo.height - width / ratio) / 2 }
}

/** The view that shows one shape large, with some room around it. */
export const viewOf = (points: number[], photo: { width: number; height: number }, ratio: number, room = 2.1): View => {
  const { left, top, width, height } = boundsOf(points)
  const wide = Math.max(width, height * ratio) * room
  return keepIn({ width: wide, x: left + width / 2 - wide / 2, y: top + height / 2 - wide / ratio / 2 }, photo, ratio)
}

export const zoomBy = (view: View, by: number, photo: { width: number; height: number }, ratio: number): View => {
  const { width } = keepIn({ ...view, width: view.width / by }, photo, ratio)
  return keepIn({ width, x: view.x + (view.width - width) / 2, y: view.y + (view.width - width) / ratio / 2 }, photo, ratio)
}

export const between = (a: View, b: View, t: number): View => ({
  // Widths change by equal shares, which looks like a steady speed.
  width: a.width * (b.width / a.width) ** t,
  x: a.x + (b.x - a.x) * zoomShare(a.width, b.width, t),
  y: a.y + (b.y - a.y) * zoomShare(a.width, b.width, t),
})
const zoomShare = (from: number, to: number, t: number) => (Math.abs(from - to) < 1 ? t : (from - from * (to / from) ** t) / (from - to))

export const outline = (points: number[]) => {
  let path = ''
  for (let i = 0; i < points.length; i += 2) path += `${i ? 'L' : 'M'}${points[i]} ${points[i + 1]}`
  return `${path}Z`
}

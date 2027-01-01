/** How a picture lies in its frame: `zoom` 1 fits it, and `x` and `y` move its middle away from the middle of the frame, in px. */
export interface ZoomView {
  zoom: number
  x: number
  y: number
}

interface Size {
  width: number
  height: number
}

export const FITTED: ZoomView = { zoom: 1, x: 0, y: 0 }
export const MOST_ZOOM = 12

/** The size of a picture that fits into a frame. */
export function fittedSize(frame: Size, ratio: number): Size {
  const width = Math.min(frame.width, frame.height * ratio)
  return { width, height: width / ratio }
}

/** Keeps the picture over the frame: no edge of it comes further in than it has to. */
export function kept({ zoom, x, y }: ZoomView, frame: Size, fitted: Size): ZoomView {
  const most = (size: number, room: number) => Math.max(0, (size * zoom - room) / 2)
  const within = (value: number, limit: number) => Math.min(Math.max(value, -limit), limit) || 0
  return { zoom, x: within(x, most(fitted.width, frame.width)), y: within(y, most(fitted.height, frame.height)) }
}

/** Zooms so that what lies below a point stays there. The point counts from the middle of the frame. */
export function zoomedAt(view: ZoomView, zoom: number, point: { x: number; y: number }, frame: Size, fitted: Size): ZoomView {
  const next = Math.min(Math.max(zoom, 1), MOST_ZOOM)
  const change = next / view.zoom
  return kept({ zoom: next, x: point.x - (point.x - view.x) * change, y: point.y - (point.y - view.y) * change }, frame, fitted)
}

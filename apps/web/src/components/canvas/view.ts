import { Observable } from './observable.ts'
import type { Bounds, Point, Size } from './geometry.ts'

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 5

/** How the image lies on the canvas. `scale` is screen pixels per image pixel; `x` and `y` are where the image's top left corner is on the canvas. */
export interface View extends Point {
  zoom: number
  scale: number
}

/** Zoom and pan of the canvas. Zoom 1 fits the image into the canvas, centred; both stay the same from image to image. */
export class CanvasView extends Observable<View> {
  private zoom = 1
  private pan: Point = { x: 0, y: 0 }
  canvas: Size = { width: 0, height: 0 }
  /** Top left corner of the canvas in the window, as of the last pointer event. */
  origin: Point = { x: 0, y: 0 }
  private image: Size = { width: 1, height: 1 }
  /** True while the user zooms or pans. */
  readonly moving = new Observable(false)
  private settle: ReturnType<typeof setTimeout> | undefined

  constructor() { super({ zoom: 1, scale: 1, x: 0, y: 0 }) }

  private get fit() { return Math.min(this.canvas.width / this.image.width, this.canvas.height / this.image.height) || 1 }

  private update() {
    const { fit, zoom, pan, canvas, image } = this
    // On whole pixels, so that the fitted image is not blurred.
    const next = {
      zoom,
      scale: fit * zoom,
      x: Math.round((canvas.width - image.width * fit) / 2) + pan.x,
      y: Math.round((canvas.height - image.height * fit) / 2) + pan.y,
    }
    const now = this.get()
    if (next.zoom !== now.zoom || next.scale !== now.scale || next.x !== now.x || next.y !== now.y) this.set(next)
  }

  setCanvas(size: Size) {
    this.canvas = size
    this.update()
  }

  setImage(size: Size) {
    this.image = size
    this.update()
  }

  /** Zoom, keeping the given point of the canvas (its centre if left out) in place. */
  zoomTo(zoom: number, around: Point = { x: this.canvas.width / 2, y: this.canvas.height / 2 }) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
    const { x, y } = this.get()
    const factor = next / this.zoom
    this.pan = { x: this.pan.x + (around.x - x) * (1 - factor), y: this.pan.y + (around.y - y) * (1 - factor) }
    this.zoom = next
    this.update()
  }

  zoomBy(step: number) { this.zoomTo(this.zoom + step) }

  panBy(dx: number, dy: number) {
    this.pan = { x: this.pan.x + dx, y: this.pan.y + dy }
    this.update()
  }

  /** Bring a part of the image to the middle, as large as fits with some room around it. */
  show(area: Bounds) {
    const { width, height } = this.canvas
    if (width === 0 || height === 0) return
    const scale = Math.min(width / Math.max(1, area.width), height / Math.max(1, area.height)) * 0.6
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, scale / this.fit))
    this.pan = { x: 0, y: 0 }
    this.update()
    const now = this.get()
    this.panBy(width / 2 - now.x - (area.x + area.width / 2) * now.scale, height / 2 - now.y - (area.y + area.height / 2) * now.scale)
  }

  reset() {
    this.zoom = 1
    this.pan = { x: 0, y: 0 }
    this.update()
  }

  /** Report a zoom or pan step; the movement counts as over when no other follows within `ms`. */
  keepMoving(ms: number) {
    clearTimeout(this.settle)
    this.moving.set(true)
    this.settle = setTimeout(() => this.moving.set(false), ms)
  }

  stopMoving() {
    clearTimeout(this.settle)
    this.moving.set(false)
  }

  toImage(p: Point): Point {
    const { scale, x, y } = this.get()
    return { x: (p.x - x) / scale, y: (p.y - y) / scale }
  }

  toCanvas(b: Bounds): Bounds {
    const { scale, x, y } = this.get()
    return { x: x + b.x * scale, y: y + b.y * scale, width: b.width * scale, height: b.height * scale }
  }
}

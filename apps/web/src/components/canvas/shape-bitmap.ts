import type { Annotation, Label } from '../../types/annotations'
import { annotationBounds, type Bounds, type Size } from './geometry.ts'
import type { AnnotationIndex } from './hit-test.ts'
import { labelAnchor, LABEL_HEIGHT, onScreen, outlineReach, outlineWidth, paintShapes, wholePixels, widestLabel, type ShapeStyle } from './paint.ts'
import type { View } from './view.ts'

export const RESTING_LABELS_FROM = 0.5

/** Repainting everything may take this long during a zoom; if it takes longer, the picture is stretched and repainted when the zoom ends. */
const FRAME_BUDGET_MS = 8
/** While zooming out with a stretched picture, its missing edges are filled in this often. */
const REFRESH_MS = 250
/** More separate changes than this are cheaper to repaint as a whole. */
const MAX_PATCHES = 60

interface Contents {
  index: AnnotationIndex
  labels: ReadonlyMap<string, Label>
  style: ShapeStyle
}

/**
 * The picture of all shapes that are not selected. It is kept between frames: a change repaints only its surroundings, panning shifts the picture and paints the uncovered edges, and zooming stretches it if painting anew is too slow.
 */
export class ShapeBitmap {
  private readonly canvas = document.createElement('canvas')
  private readonly ctx = this.canvas.getContext('2d')!
  private contents: Contents | null = null
  private hovered: Annotation | null = null
  /** The view the picture was painted for, null if it has to be painted anew. */
  private painted: View | null = null
  /** Annotations that appeared, disappeared or changed colour since the picture was painted. */
  private changed = new Set<Annotation>()
  private pixelRatio = 1
  private size: Size = { width: 0, height: 0 }
  private paintedAt = 0
  private cost = 0
  private labelReach = 0

  setContents(contents: Contents) {
    const before = this.contents
    this.contents = contents
    if (!before || before.labels !== contents.labels || before.style !== contents.style) {
      this.painted = null
      return
    }
    if (before.index === contents.index) return
    const old = new Set(before.index.annotations)
    for (const annotation of contents.index.annotations) {
      if (!old.delete(annotation)) this.changed.add(annotation)
    }
    for (const annotation of old) this.changed.add(annotation)
  }

  setHovered(annotation: Annotation | null) {
    if (annotation === this.hovered) return
    if (this.hovered) this.changed.add(this.hovered)
    if (annotation) this.changed.add(annotation)
    this.hovered = annotation
  }

  /** Bring the picture up to date and copy it to a canvas of the same size. `moving` says that the view will change again right away. */
  draw(target: CanvasRenderingContext2D, view: View, size: Size, pixelRatio: number, moving: boolean) {
    if (!this.contents) return
    if (size.width !== this.size.width || size.height !== this.size.height || pixelRatio !== this.pixelRatio) {
      this.size = size
      this.pixelRatio = pixelRatio
      this.canvas.width = Math.max(1, Math.round(size.width * pixelRatio))
      this.canvas.height = Math.max(1, Math.round(size.height * pixelRatio))
      this.painted = null
    }
    if (this.changed.size > MAX_PATCHES) this.painted = null
    this.follow(view, moving)
    if (!this.painted) this.paintAll(view)
    else if (this.changed.size > 0) this.paintChanges(this.painted)
    this.changed.clear()

    const { canvas, painted } = this
    const stretch = view.scale / painted!.scale
    const x = (view.x - painted!.x * stretch) * pixelRatio
    const y = (view.y - painted!.y * stretch) * pixelRatio
    target.save()
    target.setTransform(1, 0, 0, 1, 0, 0)
    if (stretch === 1) target.drawImage(canvas, Math.round(x), Math.round(y))
    else target.drawImage(canvas, x, y, canvas.width * stretch, canvas.height * stretch)
    target.restore()
  }

  /** Decide how the picture gets from the view it was painted for to the current one. */
  private follow(view: View, moving: boolean) {
    const { painted, pixelRatio, size } = this
    if (!painted) return
    const dx = (view.x - painted.x) * pixelRatio
    const dy = (view.y - painted.y) * pixelRatio
    if (view.scale === painted.scale) {
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return
      const wholeX = Math.round(dx), wholeY = Math.round(dy)
      const exact = Math.abs(dx - wholeX) < 0.01 && Math.abs(dy - wholeY) < 0.01
      if ((moving || exact) && Math.abs(wholeX) < this.canvas.width && Math.abs(wholeY) < this.canvas.height) this.shift(wholeX, wholeY)
      else this.painted = null
      return
    }
    if (!moving || this.cost <= FRAME_BUDGET_MS) {
      this.painted = null
      return
    }
    const stretch = view.scale / painted.scale
    const left = view.x - painted.x * stretch, top = view.y - painted.y * stretch
    const covers = left <= 0 && top <= 0 && left + size.width * stretch >= size.width && top + size.height * stretch >= size.height
    if (!covers && performance.now() - this.paintedAt > REFRESH_MS) this.painted = null
  }

  private shift(dx: number, dy: number) {
    const { ctx, canvas, painted, pixelRatio, size: { width, height } } = this
    if (!painted) return
    // A patch waiting to be painted belongs to the shapes, not to a place, so shifting first is fine.
    if (dx !== 0 || dy !== 0) {
      ctx.save()
      ctx.globalCompositeOperation = 'copy'
      ctx.drawImage(canvas, dx, dy)
      ctx.restore()
    }
    this.painted = { ...painted, x: painted.x + dx / pixelRatio, y: painted.y + dy / pixelRatio }
    const w = Math.abs(dx) / pixelRatio, h = Math.abs(dy) / pixelRatio
    if (w > 0) this.paintArea(this.painted, { x: dx > 0 ? 0 : width - w, y: 0, width: w, height })
    if (h > 0) this.paintArea(this.painted, { x: 0, y: dy > 0 ? 0 : height - h, width, height: h })
  }

  private paintAll(view: View) {
    const start = performance.now()
    this.painted = view
    this.labelReach = this.contents!.style.showLabels ? widestLabel(this.ctx, this.contents!.labels.values(), view.zoom) : 0
    this.paintArea(view, { x: 0, y: 0, ...this.size })
    this.paintedAt = performance.now()
    this.cost = this.paintedAt - start
  }

  private paintChanges(view: View) {
    const areas = [...this.changed].map(annotation => this.shapeArea(annotation, view))
    const covered = areas.reduce((sum, area) => sum + area.width * area.height, 0)
    if (covered > this.size.width * this.size.height) this.paintAll(view)
    else for (const area of areas) this.paintArea(view, area)
  }

  /** The part of the canvas a shape and its label can colour. */
  private shapeArea(annotation: Annotation, view: View): Bounds {
    const { style } = this.contents!
    const b = annotationBounds(annotation)
    const reach = outlineReach(outlineWidth(style.strokeWidth, view.zoom))
    let left = b.x * view.scale - reach, top = b.y * view.scale - reach
    let right = (b.x + b.width) * view.scale + reach
    const bottom = (b.y + b.height) * view.scale + reach
    if (this.labelReach > 0 && b.width + b.height > 0) {
      const anchor = labelAnchor(annotation)
      left = Math.min(left, anchor.x * view.scale)
      top = Math.min(top, anchor.y * view.scale - onScreen(LABEL_HEIGHT, view.zoom))
      right = Math.max(right, anchor.x * view.scale + this.labelReach)
    }
    return { x: view.x + left, y: view.y + top, width: right - left, height: bottom - top }
  }

  private paintArea(view: View, area: Bounds) {
    const { ctx, pixelRatio, contents, hovered } = this
    const { index, labels, style } = contents!
    const part = wholePixels(area, pixelRatio)
    ctx.save()
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    ctx.beginPath()
    ctx.rect(part.x, part.y, part.width, part.height)
    ctx.clip()
    ctx.clearRect(part.x, part.y, part.width, part.height)
    // Everything that reaches into this part, also with its outline or label.
    const reach = outlineReach(outlineWidth(style.strokeWidth, view.zoom))
    const left = part.x - reach - this.labelReach, top = part.y - reach
    const touching = index.touching({
      x: (left - view.x) / view.scale,
      y: (top - view.y) / view.scale,
      width: (part.x + part.width + reach - left) / view.scale,
      height: (part.y + part.height + reach + (this.labelReach > 0 ? LABEL_HEIGHT : 0) - top) / view.scale,
    })
    paintShapes(ctx, touching.map(position => index.annotations[position]), {
      view, pixelRatio, labels, style, isActive: annotation => annotation === hovered, labelsFrom: RESTING_LABELS_FROM,
    })
    ctx.restore()
  }
}

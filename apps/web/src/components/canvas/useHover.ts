import { useEffect, useState } from 'react'
import type { Annotation } from '../../types/annotations'
import { Observable } from './observable'

const SHOW_AFTER_MS = 150
/** Long enough to move the pointer from the shape to its tooltip. */
const HIDE_AFTER_MS = 100

/** Which shape the pointer rests on. Slow to change on purpose, so that nothing flickers while the pointer crosses the image. */
export class Hover {
  readonly shown = new Observable<string | null>(null)
  private enabled = true
  private under: string | null = null
  private paused = false
  private onTooltip = false
  private showTimer: ReturnType<typeof setTimeout> | undefined
  private hideTimer: ReturnType<typeof setTimeout> | undefined

  at(annotation: Annotation | null) {
    const id = this.enabled && !this.paused ? annotation?.id ?? null : null
    if (id === this.under) return
    this.under = id
    clearTimeout(this.showTimer)
    if (this.shown.get() !== null) this.hideSoon()
    if (id !== null) {
      this.showTimer = setTimeout(() => {
        clearTimeout(this.hideTimer)
        this.shown.set(id)
      }, SHOW_AFTER_MS)
    }
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
    this.clear()
  }

  private hideSoon() {
    clearTimeout(this.hideTimer)
    this.hideTimer = setTimeout(() => { if (!this.onTooltip && this.under !== this.shown.get()) this.shown.set(null) }, HIDE_AFTER_MS)
  }

  /** The pointer went onto the tooltip or left it. */
  tooltip(entered: boolean) {
    this.onTooltip = entered
    if (!entered) this.hideSoon()
  }

  clear() {
    clearTimeout(this.showTimer)
    clearTimeout(this.hideTimer)
    this.under = null
    this.onTooltip = false
    this.shown.set(null)
  }

  /** Nothing is hovered while something is dragged. */
  pause(paused: boolean) {
    this.paused = paused
    if (paused) this.clear()
  }
}

export function useHover(enabled: boolean, imageId: string | null): Hover {
  const [hover] = useState(() => new Hover())
  useEffect(() => {
    hover.setEnabled(enabled)
    return () => hover.clear()
  }, [hover, enabled, imageId])
  return hover
}

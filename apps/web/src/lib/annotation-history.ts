import { groupByImage, invert, type AnnotationChange } from './annotation-store.ts'

interface Stack {
  past: AnnotationChange[][]
  future: AnnotationChange[][]
}

/** Undo and redo per image. It keeps the edits themselves, so undoing one touches nothing but what that edit touched. */
export class AnnotationHistory {
  private stacks = new Map<string, Stack>()
  private listeners = new Set<() => void>()
  private readonly maxSteps: number
  private readonly maxImages: number

  /** So many images that one edit of a whole job, such as deleting all of its annotations, can be undone on each of them. */
  constructor(maxSteps = 50, maxImages = 1000) {
    this.maxSteps = maxSteps
    this.maxImages = maxImages
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  canUndo(imageId: string | null): boolean {
    return !!imageId && !!this.stacks.get(imageId)?.past.length
  }

  canRedo(imageId: string | null): boolean {
    return !!imageId && !!this.stacks.get(imageId)?.future.length
  }

  record(changes: readonly AnnotationChange[]): void {
    for (const [imageId, group] of groupByImage(changes)) {
      const past = [...(this.stacks.get(imageId)?.past ?? []), group].slice(-this.maxSteps)
      this.stacks.delete(imageId)
      this.stacks.set(imageId, { past, future: [] })
    }
    // The map keeps insertion order, so the first image is the one edited longest ago.
    for (const imageId of this.stacks.keys()) {
      if (this.stacks.size <= this.maxImages) break
      this.stacks.delete(imageId)
    }
    this.changed()
  }

  /** The edits that take the image one step back, or null when there is nothing to undo. */
  undo(imageId: string | null): AnnotationChange[] | null {
    const stack = imageId ? this.stacks.get(imageId) : undefined
    const step = stack?.past.pop()
    if (!stack || !step) return null
    stack.future.push(step)
    this.changed()
    return invert(step)
  }

  redo(imageId: string | null): AnnotationChange[] | null {
    const stack = imageId ? this.stacks.get(imageId) : undefined
    const step = stack?.future.pop()
    if (!stack || !step) return null
    stack.past.push(step)
    this.changed()
    return step
  }

  clear(): void {
    this.stacks.clear()
    this.changed()
  }

  private changed(): void {
    this.listeners.forEach(listener => listener())
  }
}

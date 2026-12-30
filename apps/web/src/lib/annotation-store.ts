import type { Annotation } from '../types/annotations'

/**
 * One edit to one annotation. `before` is null when it was added, `after` is null when it was removed.
 * `index` is its place in the image's list, so that undoing a removal puts it back in the same drawing order.
 */
export interface AnnotationChange {
  before: Annotation | null
  after: Annotation | null
  index?: number
}

const NONE: readonly Annotation[] = Object.freeze([])

export const changedAnnotation = (change: AnnotationChange): Annotation => (change.after ?? change.before)!

/** The same edits backwards. */
export function invert(changes: readonly AnnotationChange[]): AnnotationChange[] {
  return changes.map(({ before, after, index }) => ({ before: after, after: before, index })).reverse()
}

/** IDs only have to be unique in the browser. They must not look like a UUID: those are taken for server IDs when read back. */
export function newAnnotationId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function groupByImage(changes: readonly AnnotationChange[]): Map<string, AnnotationChange[]> {
  const groups = new Map<string, AnnotationChange[]>()
  for (const change of changes) {
    const { imageId } = changedAnnotation(change)
    const group = groups.get(imageId)
    if (group) group.push(change)
    else groups.set(imageId, [change])
  }
  return groups
}

/**
 * Annotations of every loaded image, kept per image: a list keeps its identity until that image changes, so loading or
 * editing one image never re-renders what shows another. IDs are only unique within an image.
 */
export class AnnotationStore {
  private lists = new Map<string, readonly Annotation[]>()
  private listeners = new Set<() => void>()
  private everything: Annotation[] | null = null

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  has(imageId: string): boolean {
    return this.lists.has(imageId)
  }

  get(imageId: string | null | undefined): readonly Annotation[] {
    return (imageId && this.lists.get(imageId)) || NONE
  }

  all(): readonly Annotation[] {
    this.everything ??= [...this.lists.values()].flat()
    return this.everything
  }

  set(imageId: string, annotations: readonly Annotation[]): void {
    this.lists.set(imageId, annotations)
    this.changed()
  }

  /** The lists of several images, announced once. */
  setMany(lists: ReadonlyArray<readonly [string, readonly Annotation[]]>): void {
    for (const [imageId, annotations] of lists) this.lists.set(imageId, annotations)
    this.changed()
  }

  remove(imageId: string): void {
    this.lists.delete(imageId)
    this.changed()
  }

  clear(): void {
    this.lists.clear()
    this.changed()
  }

  /** Apply edits and return them with the positions of removed annotations filled in. */
  commit(changes: readonly AnnotationChange[]): AnnotationChange[] {
    if (changes.length === 0) return []
    const applied: AnnotationChange[] = []
    for (const [imageId, group] of groupByImage(changes)) {
      const byId = new Map(group.map(change => [changedAnnotation(change).id, change]))
      const next: Annotation[] = []
      this.get(imageId).forEach((annotation, index) => {
        const change = byId.get(annotation.id)
        if (!change) {
          next.push(annotation)
          return
        }
        byId.delete(annotation.id)
        applied.push({ before: change.before ?? annotation, after: change.after, index })
        if (change.after) next.push(change.after)
      })
      // What is left was not in the list: added, or brought back by undo at its old position.
      const added = [...byId.values()].filter(change => change.after)
      for (const change of added.filter(c => c.index !== undefined).sort((a, b) => a.index! - b.index!)) {
        next.splice(change.index!, 0, change.after!)
      }
      for (const change of added) {
        if (change.index === undefined) next.push(change.after!)
        applied.push(change)
      }
      this.lists.set(imageId, next)
    }
    this.changed()
    return applied
  }

  private changed(): void {
    this.everything = null
    this.listeners.forEach(listener => listener())
  }
}

/** The same with labels that exist: where the label is gone, the given one takes its place, without the attributes, which belonged to the old one. Without one to give, such shapes are left out. */
export function withKnownLabels<T extends Pick<Annotation, 'labelId' | 'attributes'>>(shapes: readonly T[], labels: ReadonlyArray<{ id: string }>, instead: string | null): T[] {
  const known = new Set(labels.map(({ id }) => id))
  return shapes.flatMap(shape => known.has(shape.labelId) ? shape : instead ? { ...shape, labelId: instead, attributes: undefined } : [])
}

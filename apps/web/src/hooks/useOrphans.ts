import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { AnnotationStore } from '@/lib/annotation-store'
import type { Annotation, Label } from '@/types/annotations'

const ASK_AGAIN_MS = 10_000
const NONE: Annotation[] = []

/**
 * Annotations whose label is gone.
 *
 * The labels of a job are read when it opens, but its annotations for as long as the page is open, so an unknown label is most likely a new one. `refreshLabels` then asks the server, and only what the server does not know either counts as gone.
 *
 * Those on an image that may not be edited are left out: nobody here could do anything about them.
 */
export function useOrphans(store: AnnotationStore, labels: Label[], refreshLabels?: () => Promise<string[]>, canEdit?: (imageId: string) => boolean): Annotation[] {
  const annotations = useSyncExternalStore(store.subscribe, () => store.all())
  const unknown = useMemo(() => {
    const known = new Set(labels.map(label => label.id))
    return annotations.filter(({ labelId, imageId }) => !known.has(labelId) && (canEdit?.(imageId) ?? true))
  }, [annotations, labels, canEdit])

  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const toAsk = [...new Set(unknown.map(annotation => annotation.labelId))].filter(id => !gone.has(id)).sort().join()
  useEffect(() => {
    if (!refreshLabels || !toAsk) return
    let left = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      try {
        const existing = await refreshLabels()
        if (!left) setGone(before => new Set([...before, ...toAsk.split(',').filter(id => !existing.includes(id))]))
      } catch (error) {
        console.error('Failed to read the labels again:', error)
        if (!left) timer = setTimeout(() => void ask(), ASK_AGAIN_MS)
      }
    }
    void ask()
    return () => {
      left = true
      clearTimeout(timer)
    }
  }, [toAsk, refreshLabels])

  // Without any label there is nothing to choose from
  if (labels.length === 0) return NONE
  return refreshLabels ? unknown.filter(annotation => gone.has(annotation.labelId)) : unknown
}

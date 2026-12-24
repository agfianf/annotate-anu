import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import toast from 'react-hot-toast'
import type { NewShape } from '../components/canvas/gestures'
import { AnnotationHistory } from '../lib/annotation-history'
import type { AnnotationChange } from '../lib/annotation-store'
import { withoutKnown } from '../lib/annotation-dedup'
import { fromDetections, type Detections, type Outcome } from '../lib/detections'
import type { Annotation, AttributeValue } from '../types/annotations'
import type { JobStorage } from './useJobStorage'

/**
 * Every edit a user can make to annotations, each of them undoable except hiding, which is not stored. All functions keep their identity, and read the image and label at the moment they are called.
 *
 * With `isReadOnly` nothing is changed, whatever asks for it. Hiding still works.
 */
export function useAnnotationActions(storage: JobStorage, selectedLabelId: string | null, isReadOnly: boolean) {
  const { store, loader, isJobMode, commit, currentImageId } = storage
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the history belongs to the annotations in the store
  const history = useMemo(() => new AnnotationHistory(), [store])
  const canUndo = useSyncExternalStore(history.subscribe, () => history.canUndo(currentImageId))
  const canRedo = useSyncExternalStore(history.subscribe, () => history.canRedo(currentImageId))

  const live = useRef({ commit, currentImageId, selectedLabelId, isReadOnly })
  useEffect(() => { live.current = { commit, currentImageId, selectedLabelId, isReadOnly } })

  const edit = useCallback((changes: AnnotationChange[]) => {
    if (changes.length > 0 && !live.current.isReadOnly) history.record(live.current.commit(changes))
  }, [history])

  /** Current versions of the given annotations of the image on screen. */
  const find = useCallback((ids: readonly string[]) => {
    const wanted = new Set(ids)
    return store.get(live.current.currentImageId).filter(annotation => wanted.has(annotation.id))
  }, [store])

  const change = useCallback((ids: readonly string[], patch: Partial<Annotation>) => {
    const updatedAt = Date.now()
    edit(find(ids).map(before => ({ before, after: { ...before, ...patch, updatedAt } as Annotation })))
  }, [edit, find])

  /** Whether the shape was added. */
  const add = useCallback((shape: NewShape): boolean => {
    const { currentImageId, selectedLabelId } = live.current
    if (!currentImageId) {
      toast.error('Please load an image first')
      return false
    }
    if (!selectedLabelId) {
      toast.error('Please select a label before creating annotations')
      return false
    }
    const now = Date.now()
    edit([{ before: null, after: { ...shape, imageId: currentImageId, labelId: selectedLabelId, createdAt: now, updatedAt: now } }])
    return true
  }, [edit])

  const updateMany = useCallback((annotations: Annotation[]) => {
    const updatedAt = Date.now()
    const current = new Map(find(annotations.map(a => a.id)).map(a => [a.id, a]))
    edit(annotations.flatMap(annotation => {
      const before = current.get(annotation.id)
      return before ? [{ before, after: { ...annotation, updatedAt } }] : []
    }))
  }, [edit, find])

  const update = useCallback((annotation: Annotation) => updateMany([annotation]), [updateMany])

  const removeAnnotations = useCallback((annotations: readonly Annotation[]) => {
    edit(annotations.map(before => ({ before, after: null })))
  }, [edit])

  /** Also for annotations of other images. */
  const relabelAnnotations = useCallback((annotations: readonly Annotation[], labelId: string) => {
    const updatedAt = Date.now()
    edit(annotations.map(before => ({ before, after: { ...before, labelId, updatedAt } })))
  }, [edit])

  const removeMany = useCallback((ids: string[]) => removeAnnotations(find(ids)), [removeAnnotations, find])
  const remove = useCallback((id: string) => removeMany([id]), [removeMany])

  /** One step to undo, whatever the number. */
  const changeLabels = useCallback((ids: readonly string[], labelId: string) => {
    change(find(ids).filter(a => a.labelId !== labelId).map(a => a.id), { labelId })
  }, [change, find])
  const changeLabel = useCallback((id: string, labelId: string) => changeLabels([id], labelId), [changeLabels])

  const changeAttributes = useCallback((id: string, attributes: Record<string, AttributeValue>) => {
    change([id], { attributes })
    toast.success('Attributes updated')
  }, [change])

  const toggleVisibility = useCallback((ids: string[]) => {
    live.current.commit(
      find(ids).map(before => ({ before, after: { ...before, isVisible: !(before.isVisible ?? true) } })),
      { save: false },
    )
  }, [find])

  const toggleOne = useCallback((id: string) => toggleVisibility([id]), [toggleVisibility])

  /** Adds what a model found, except what is on the image already. That may be another image than the one on screen, so its annotations are loaded first. */
  const addDetections = useCallback(async (results: Detections): Promise<Outcome> => {
    const { currentImageId, selectedLabelId } = live.current
    const imageId = results.imageId || currentImageId
    if (!imageId) return { found: 0, added: 0 }
    const found = fromDetections(results, imageId, results.labelId || selectedLabelId)
    // Without them the results are still worth keeping
    if (isJobMode) await loader.load(imageId).catch(() => {})
    // Two texts read from one image have the same box
    const added = results.attributes ? found : withoutKnown(found, store.get(imageId))
    edit(added.map(after => ({ before: null, after })))
    return { found: found.length, added: added.length }
  }, [edit, isJobMode, loader, store])

  const undo = useCallback(() => {
    const changes = live.current.isReadOnly ? null : history.undo(live.current.currentImageId)
    if (changes) live.current.commit(changes)
  }, [history])

  const redo = useCallback(() => {
    const changes = live.current.isReadOnly ? null : history.redo(live.current.currentImageId)
    if (changes) live.current.commit(changes)
  }, [history])

  const clearHistory = useCallback(() => history.clear(), [history])

  return {
    canUndo, canRedo, undo, redo, clearHistory, edit,
    add, update, updateMany, remove, removeMany, removeAnnotations, relabelAnnotations,
    changeLabel, changeLabels, changeAttributes, toggleVisibility, toggleOne, addDetections,
  }
}

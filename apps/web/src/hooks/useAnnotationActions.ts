import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import toast from 'react-hot-toast'
import type { Copy, NewShape } from '../components/canvas/gestures'
import { AnnotationHistory } from '../lib/annotation-history'
import { withKnownLabels, type AnnotationChange } from '../lib/annotation-store'
import { withoutKnown } from '../lib/annotation-dedup'
import { fromDetections, type Detections, type Outcome } from '../lib/detections'
import { accepting } from '../lib/suggestions'
import type { Annotation, AttributeValue } from '../types/annotations'
import type { JobStorage } from './useJobStorage'

/**
 * Every edit a user can make to annotations, each of them undoable except hiding, which is not stored. All functions keep their identity, and read the image and label at the moment they are called.
 *
 * With `isReadOnly` nothing is changed, whatever asks for it. In a set, where each image has a job of its own, `canEdit` of the storage says it for each. Hiding still works.
 */
export function useAnnotationActions(storage: JobStorage, selectedLabelId: string | null, isReadOnly: boolean) {
  const { store, suggestions, loader, isOnServer, labels, commit, addSuggestions, canEdit, currentImageId } = storage
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the history belongs to the annotations in the store
  const history = useMemo(() => new AnnotationHistory(), [store])
  const canUndo = useSyncExternalStore(history.subscribe, () => history.canUndo(currentImageId))
  const canRedo = useSyncExternalStore(history.subscribe, () => history.canRedo(currentImageId))

  const live = useRef({ commit, addSuggestions, canEdit, currentImageId, labels, selectedLabelId, isReadOnly })
  useEffect(() => { live.current = { commit, addSuggestions, canEdit, currentImageId, labels, selectedLabelId, isReadOnly } })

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
    const { currentImageId, selectedLabelId, canEdit } = live.current
    if (currentImageId && !canEdit(currentImageId)) return false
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

  /** One step to undo, whatever the number. Copies whose label is gone get the label for new shapes. Returns the IDs of those that were added. */
  const addCopies = useCallback((copies: readonly Copy[]): string[] => {
    const { currentImageId, labels, selectedLabelId, isReadOnly, canEdit } = live.current
    if (!currentImageId || isReadOnly || !canEdit(currentImageId)) return []
    const known = withKnownLabels(copies, labels, selectedLabelId)
    if (known.length < copies.length) toast.error('Please select a label: the one of the copied annotation does not exist here')
    const now = Date.now()
    edit(known.map(copy => ({ before: null, after: { ...copy, imageId: currentImageId, createdAt: now, updatedAt: now } })))
    return known.map(({ id }) => id)
  }, [edit])

  const updateMany = useCallback((annotations: Annotation[]) => {
    const updatedAt = Date.now()
    const current = new Map(find(annotations.map(a => a.id)).map(a => [a.id, a]))
    edit(annotations.flatMap(annotation => {
      const before = current.get(annotation.id)
      return before ? [{ before, after: { ...annotation, updatedAt } }] : []
    }))
  }, [edit, find])

  /** Also on other images, as long as they are loaded. Each image has a step of its own to undo. */
  const updateAnywhere = useCallback((annotations: readonly Annotation[]) => {
    const updatedAt = Date.now()
    const current = new Map(store.all().map(a => [a.id, a]))
    edit(annotations.flatMap(annotation => {
      const before = current.get(annotation.id) as Annotation | undefined
      return before ? [{ before, after: { ...annotation, updatedAt } }] : []
    }))
  }, [edit, store])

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

  const findSuggestions = useCallback((ids: readonly string[]) => {
    const wanted = new Set(ids)
    return suggestions.get(live.current.currentImageId).filter(suggestion => wanted.has(suggestion.id))
  }, [suggestions])

  const toggleVisibility = useCallback((ids: string[]) => {
    live.current.commit(
      [...find(ids), ...findSuggestions(ids)].map(before => ({ before, after: { ...before, isVisible: !(before.isVisible ?? true) } })),
      { save: false },
    )
  }, [find, findSuggestions])

  const toggleOne = useCallback((id: string) => toggleVisibility([id]), [toggleVisibility])

  /** Adds what a model found, except what is on the image already. That may be another image than the one on screen, so its annotations are loaded first. */
  const addDetections = useCallback(async (results: Detections): Promise<Outcome> => {
    const { currentImageId, selectedLabelId, canEdit } = live.current
    const imageId = results.imageId || currentImageId
    if (!imageId || !canEdit(imageId)) return { found: 0, added: 0 }
    const found = fromDetections(results, imageId, results.labelId || selectedLabelId)
    // Without them the results are still worth keeping
    if (isOnServer) await loader.load(imageId).catch(() => {})
    // Two texts read from one image have the same box
    const added = results.attributes ? found : withoutKnown(found, store.get(imageId))
    edit(added.map(after => ({ before: null, after })))
    return { found: found.length, added: added.length }
  }, [edit, isOnServer, loader, store])

  /** Keeps what a model found as suggestions, for somebody to accept or reject. Without a job there is nowhere to keep them, so there they become annotations at once. */
  const suggest = useCallback(async (results: Detections): Promise<Outcome> => {
    const { currentImageId, selectedLabelId, isReadOnly, canEdit } = live.current
    const imageId = results.imageId || currentImageId
    if (!isOnServer) return addDetections(results)
    if (!imageId || isReadOnly || !canEdit(imageId)) return { found: 0, added: 0 }
    // Loaded first, so that the answer does not come before what was there
    await loader.load(imageId).catch(() => {})
    return live.current.addSuggestions(fromDetections(results, imageId, results.labelId || selectedLabelId), results)
  }, [addDetections, isOnServer, loader])

  /** Makes labels of suggestions, as they are or with another label. One step to undo, whatever the number. */
  const accept = useCallback((ids: readonly string[], labelId?: string) => edit(accepting(findSuggestions(ids), labelId)), [edit, findSuggestions])
  const reject = useCallback((ids: readonly string[]) => edit(findSuggestions(ids).map(before => ({ before, after: null }))), [edit, findSuggestions])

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
    add, addCopies, update, updateMany, updateAnywhere, remove, removeMany, removeAnnotations, relabelAnnotations,
    changeLabel, changeLabels, changeAttributes, toggleVisibility, toggleOne, addDetections, suggest, accept, reject,
  }
}

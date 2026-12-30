/**
 * Everything the annotation page works on: images, labels and annotations, either of a job (loaded from the API, edits saved to it) or of this browser (IndexedDB) when there is no job.
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { convertBackendAnnotations } from '../lib/annotation-converter'
import { AnnotationLoader, type LoadStatus } from '../lib/annotation-loader'
import type { Detections, Outcome } from '../lib/detections'
import { AnnotationStore, changedAnnotation, groupByImage, type AnnotationChange } from '../lib/annotation-store'
import { annotationsApi, suggestionsApi, type ImageAnnotationsResponse, type ImageResponse, type Label as BackendLabel } from '../lib/api-client'
import { inOrderMade } from '../lib/label-order'
import { imageAnnotationsQuery } from '../lib/queries'
import { retried } from '../lib/retry'
import { annotationStorage } from '../lib/storage'
import { toPredictionItem, toSuggestion } from '../lib/suggestions'
import { generateUUID } from '../lib/utils'
import type { Annotation, ImageData, Label } from '../types/annotations'
import { useAutoSave } from './useAutoSave'
import { useJobContext } from './useJobContext'
import { useStorage } from './useStorage'

function backendLabelToLabel(label: BackendLabel): Label {
  return {
    id: label.id,
    name: label.name,
    color: label.color,
    createdAt: new Date(label.created_at || Date.now()).getTime(),
    attributeDefinitions: label.attributes_schema || [],
  }
}

/** Job images are known by the ID of the shared image, which is what links from the explore tab use. */
function apiImageToImageData(image: ImageResponse): ImageData {
  return {
    id: image.shared_image_id || image.id,
    name: image.filename,
    displayName: image.filename,
    width: image.width,
    height: image.height,
    blob: new Blob(), // The file is fetched from the API when it is shown
    createdAt: new Date(image.created_at).getTime(),
    s3Key: image.s3_key,
    jobImageId: image.id,
    jobId: image.job_id,
  }
}

/** Annotations of one image as the page uses them. An ID that occurs twice is replaced, so that both can be edited. */
function asOnThePage(image: ImageData, { detections, segmentations, predictions }: ImageAnnotationsResponse): { loaded: Annotation[]; suggested: Annotation[] } {
  const seen = new Set<string>()
  const loaded = convertBackendAnnotations(detections, segmentations, image.width, image.height).map(annotation => {
    const own = { ...annotation, imageId: image.id }
    if (seen.has(own.id)) {
      own.id = `backend-${own.backendId}`
      own.originalFrontendId = undefined
    }
    seen.add(own.id)
    return own
  })
  return { loaded, suggested: predictions.map(row => toSuggestion(row, image.id, image.width, image.height)) }
}

/** What the server has for these images, and when it was asked. */
async function askForImages(images: readonly ImageData[]): Promise<{ since: number; answers: ImageAnnotationsResponse[] }> {
  const since = Date.now()
  return { since, answers: await retried(() => annotationsApi.getForImages(images[0].jobId!, images.map(image => image.jobImageId!))) }
}

export interface CommitOptions {
  /** False for what only concerns this browser, such as hiding an annotation. */
  save?: boolean
}

/**
 * @param jobId - Job ID from the URL (null to work on the images stored in this browser)
 * @param openImageId - Image the URL asks for
 */
export function useJobStorage(jobId: string | null, projectId?: string, openImageId?: string | null) {
  const isJobMode = jobId !== null
  // A new job starts with nothing loaded, hence the otherwise unused dependency.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = useMemo(() => new AnnotationStore(), [jobId])
  // What models suggest for the images of a job, apart from the annotations because it is none yet
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const suggestions = useMemo(() => new AnnotationStore(), [jobId])
  const local = useStorage(store, projectId, !isJobMode)
  const job = useJobContext(jobId)
  const queryClient = useQueryClient()
  const { saver, state: saveState, isOnline, config: autoSaveConfig, setConfig: setAutoSaveConfig, connect } = useAutoSave(jobId)

  const jobImages = useMemo(() => job.images.map(apiImageToImageData), [job.images])
  const jobLabels = useMemo(() => (job.job?.labels ?? []).map(backendLabelToLabel), [job.job?.labels])
  const images = isJobMode ? jobImages : local.images
  const labels = useMemo(() => inOrderMade(isJobMode ? jobLabels : local.labels), [isJobMode, jobLabels, local.labels])
  // Exports number their classes in the order the server gives the labels, by name, as project exports do. It must not follow the digit keys: files exported before and after would mix up their classes.
  const exportLabels = isJobMode ? jobLabels : local.labels
  const imagesById = useMemo(() => new Map(images.map(image => [image.id, image])), [images])

  // The image on screen: the one chosen last, else the one the URL asks for, else the first.
  const [chosenImageId, setChosenImageId] = useState<string | null>(null)
  const jobImageId = useMemo(() => {
    if (chosenImageId && imagesById.has(chosenImageId)) return chosenImageId
    return (images.find(image => image.id === openImageId || image.jobImageId === openImageId) ?? images[0])?.id ?? null
  }, [chosenImageId, imagesById, images, openImageId])
  const currentImageId = isJobMode ? jobImageId : local.currentImageId
  const setCurrentImageId = isJobMode ? setChosenImageId : local.setCurrentImageId
  const currentImage = currentImageId ? imagesById.get(currentImageId) : undefined

  const loader = useMemo(() => new AnnotationLoader(async imageIds => {
    const wanted = isJobMode ? imageIds.flatMap(id => imagesById.get(id) ?? []) : []
    if (wanted.length === 0) return
    /** `since` is when the server was asked. The answer may be older than what was drawn or saved while waiting for it, which the saver lays over it. */
    const keep = (since: number, answers: readonly ImageAnnotationsResponse[]) => {
      const parts = wanted.map((image, i) => [image.id, asOnThePage(image, answers[i])] as const)
      store.setMany(parts.map(([id, { loaded }]) => [id, saver ? saver.merge(id, loaded, since) : loaded]))
      suggestions.setMany(parts.map(([id, { suggested }]) => [id, saver ? saver.mergeSuggestions(id, suggested, since) : suggested]))
    }
    if (wanted.length === 1) {
      // Resting on the link of the job may have asked for them already
      const query = imageAnnotationsQuery(wanted[0].jobImageId!)
      const { since, annotations } = await queryClient.fetchQuery(query)
      queryClient.removeQueries({ queryKey: query.queryKey, exact: true })
      return keep(since, [annotations])
    }
    const { since, answers } = await askForImages(wanted)
    keep(since, answers)
  }), [isJobMode, imagesById, store, suggestions, saver, queryClient])

  /** How many annotations are on each image, as far as the page itself has not loaded them. */
  const storedCounts = useMemo(() => new Map(images.map(image => [image.id, job.counts.get(image.jobImageId ?? '') ?? 0])), [images, job.counts])

  useEffect(() => connect((imageId, id, backendId) => {
    const annotation = store.get(imageId).find(a => a.id === id)
    if (annotation) store.commit([{ before: annotation, after: { ...annotation, backendId } }])
  }), [connect, store])

  useEffect(() => {
    if (isJobMode && currentImageId) loader.load(currentImageId).catch(error => console.error('Failed to load annotations:', error))
  }, [isJobMode, currentImageId, loader])

  const annotationStatus: LoadStatus = useSyncExternalStore(
    loader.subscribe,
    () => isJobMode ? loader.status(currentImageId) : 'ready',
  )
  const currentAnnotations = useSyncExternalStore(store.subscribe, () => store.get(currentImageId)) as Annotation[]

  /** Load every image's annotations, for actions on the whole job. Rejects when one is missing, so nothing acts on a part of them. */
  const loadAllAnnotations = useCallback(async (onProgress?: (done: number, total: number) => void) => {
    if (isJobMode) await loader.loadAll(images.map(image => image.id), onProgress)
    return store.all() as Annotation[]
  }, [isJobMode, loader, images, store])

  const retryAnnotations = useCallback(() => {
    if (currentImageId) loader.load(currentImageId).catch(() => {})
  }, [currentImageId, loader])

  /** Apply edits to the page at once and store them. Returns them as applied, ready for the undo history. */
  const commit = useCallback((changes: readonly AnnotationChange[], { save = true }: CommitOptions = {}): AnnotationChange[] => {
    const isSuggestion = (change: AnnotationChange) => !!changedAnnotation(change).isSuggestion
    // In one list, so that undoing a decision about a suggestion takes back both what it removed and what it added
    const applied = [...suggestions.commit(changes.filter(isSuggestion)), ...store.commit(changes.filter(change => !isSuggestion(change)))]
    if (!isJobMode) {
      const put = applied.flatMap(({ after }) => after ? [{ ...after, projectId }] : [])
      const remove = applied.flatMap(({ before, after }) => before && !after ? [before.id] : [])
      annotationStorage.write(put, remove).catch(error => {
        console.error('Failed to store annotations:', error)
        toast.error('Failed to save annotations in this browser')
      })
    } else if (save && saver) {
      for (const [imageId, group] of groupByImage(applied)) {
        const image = imagesById.get(imageId)
        if (image?.jobImageId) saver.edit(group, { serverImageId: image.jobImageId, width: image.width, height: image.height })
      }
    }
    return applied
  }, [store, suggestions, isJobMode, projectId, saver, imagesById])

  /** Keep what a model found on one image as suggestions. The server leaves out what is on the image already and what was rejected there before. */
  const addSuggestions = useCallback(async (found: readonly Annotation[], { modelId = 'unknown', modelName = modelId, runId = generateUUID(), settings }: Detections): Promise<Outcome> => {
    const image = found.length > 0 ? imagesById.get(found[0].imageId) : undefined
    if (!image?.jobImageId) return { found: 0, added: 0 }
    // What was drawn or rejected here a moment ago counts as well
    await saver?.flush().catch(() => {})
    const { predictions, known, rejected_before } = await suggestionsApi.add(image.jobImageId, {
      run: { id: runId, model_id: modelId, model_name: modelName.slice(0, 255), settings },
      items: found.flatMap(annotation => toPredictionItem(annotation, image.width, image.height) ?? []),
    })
    const there = new Set(suggestions.get(image.id).map(suggestion => suggestion.id))
    suggestions.commit(predictions.filter(row => !there.has(row.id)).map(row => ({ before: null, after: toSuggestion(row, image.id, image.width, image.height) })))
    void queryClient.invalidateQueries({ queryKey: ['suggestions', jobId] })
    return { found: predictions.length + known + rejected_before, added: predictions.length, isSuggested: true, rejectedBefore: rejected_before }
  }, [imagesById, saver, suggestions, queryClient, jobId])

  return {
    isJobMode,
    jobId,
    job: job.job,
    // undefined = no job, all models; null = job without configured models; string[] = the models allowed
    allowedModelIds: isJobMode ? job.job?.allowed_model_ids ?? null : undefined,

    images,
    labels,
    exportLabels,
    refreshLabels: isJobMode ? job.refreshLabels : undefined,
    currentImage,
    currentImageId,
    setCurrentImageId,
    loading: isJobMode ? job.loading : local.loading,
    error: isJobMode ? job.error : local.error,
    retry: isJobMode ? job.retry : local.reload,

    store,
    suggestions,
    loader,
    currentAnnotations,
    storedCounts,
    annotationStatus,
    retryAnnotations,
    loadAllAnnotations,
    commit,
    addSuggestions,

    saveState,
    isOnline,
    pendingEdits: useCallback(() => saver?.getState().pending ?? 0, [saver]),
    saveNow: useCallback(async () => { await saver?.flush() }, [saver]),
    discardUnsaved: useCallback(() => { saver?.discard() }, [saver]),
    autoSaveConfig,
    setAutoSaveConfig,

    addImage: local.addImage,
    removeImage: local.removeImage,
    addLabel: local.addLabel,
    updateLabel: local.updateLabel,
    removeLabel: local.removeLabel,
    resetAll: local.resetAll,
  }
}

export type JobStorage = ReturnType<typeof useJobStorage>

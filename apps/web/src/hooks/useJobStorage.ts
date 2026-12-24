/**
 * Everything the annotation page works on: images, labels and annotations, either of a job (loaded from the API, edits saved to it) or of this browser (IndexedDB) when there is no job.
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import toast from 'react-hot-toast'
import { convertBackendAnnotations } from '../lib/annotation-converter'
import { AnnotationLoader, type LoadStatus } from '../lib/annotation-loader'
import { AnnotationStore, groupByImage, type AnnotationChange } from '../lib/annotation-store'
import { annotationsApi, type ImageResponse, type Label as BackendLabel } from '../lib/api-client'
import { inOrderMade } from '../lib/label-order'
import { retried } from '../lib/retry'
import { annotationStorage } from '../lib/storage'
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

/** Annotations of one image as the page uses them. An ID that occurs twice is replaced, so that both can be edited. `since` is when the server was asked. */
async function fetchAnnotations(image: ImageData): Promise<{ since: number; loaded: Annotation[] }> {
  const since = Date.now()
  const { detections, segmentations } = await retried(() => annotationsApi.getForImage(image.jobImageId!))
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
  return { since, loaded }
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
  const local = useStorage(store, projectId, !isJobMode)
  const job = useJobContext(jobId)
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

  const loader = useMemo(() => new AnnotationLoader(async imageId => {
    const image = isJobMode ? imagesById.get(imageId) : undefined
    if (!image) return
    const { since, loaded } = await fetchAnnotations(image)
    // The answer may be older than what was drawn or saved while waiting for it, which the saver lays over it.
    store.set(imageId, saver ? saver.merge(imageId, loaded, since) : loaded)
  }), [isJobMode, imagesById, store, saver])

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
    const applied = store.commit(changes)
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
  }, [store, isJobMode, projectId, saver, imagesById])

  return {
    isJobMode,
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
    loader,
    currentAnnotations,
    annotationStatus,
    retryAnnotations,
    loadAllAnnotations,
    commit,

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

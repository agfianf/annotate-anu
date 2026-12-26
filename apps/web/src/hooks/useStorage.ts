import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Annotation, ImageData, Label } from '@/types/annotations'
import { imageStorage, annotationStorage, labelStorage, projectStorage, DEFAULT_PROJECT_ID } from '@/lib/storage'
import type { AnnotationStore } from '@/lib/annotation-store'
import { inTurn } from '@/lib/in-turn'

interface LocalContents {
  images: ImageData[]
  annotations: Annotation[]
  labels: Label[]
}

async function readProject(projectId: string): Promise<LocalContents> {
  await projectStorage.ensureDefault()
  const [images, annotations, labels] = await Promise.all([
    imageStorage.getAllByProject(projectId),
    annotationStorage.getAllByProject(projectId),
    labelStorage.getAllByProject(projectId),
  ])
  // The database returns them by ID, which is random
  const inOrder = (a: { createdAt: number }, b: { createdAt: number }) => a.createdAt - b.createdAt
  return { images: images.sort(inOrder), annotations: annotations.sort(inOrder), labels }
}

/** Images and labels kept in this browser (work without a job). Their annotations go into `store`. */
export function useStorage(store: AnnotationStore, projectId: string = DEFAULT_PROJECT_ID, enabled = true) {
  const [images, setImages] = useState<ImageData[]>([])
  const [labels, setLabels] = useState<Label[]>([])
  const [currentImageId, setCurrentImageId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Reading everything and adding something wait for each other. Otherwise a read could already contain what is being added, which was then listed twice, or be too old to contain it and take it off the list.
  const [take] = useState(inTurn)

  const show = useCallback(({ images, annotations, labels }: LocalContents) => {
    const byImage = new Map<string, Annotation[]>(images.map(image => [image.id, []]))
    for (const annotation of annotations) {
      const list = byImage.get(annotation.imageId)
      if (list) list.push(annotation)
      else byImage.set(annotation.imageId, [annotation])
    }
    store.clear()
    byImage.forEach((list, imageId) => store.set(imageId, list))
    setImages(images)
    setLabels(labels)
    setCurrentImageId(current => images.some(image => image.id === current) ? current : images[0]?.id ?? null)
    setError(null)
    setLoading(false)
  }, [store])

  const loadData = useCallback(() => take(async () => {
    try {
      show(await readProject(projectId))
    } catch (error) {
      console.error('Failed to load data from IndexedDB:', error)
      setError('The images stored in this browser could not be read')
      setLoading(false)
    }
  }), [projectId, show, take])

  // Reload whenever the active project changes
  useEffect(() => {
    if (!enabled) return
    let current = true
    void take(() => readProject(projectId).then(
      contents => { if (current) show(contents) },
      error => {
        console.error('Failed to load data from IndexedDB:', error)
        if (!current) return
        setError('The images stored in this browser could not be read')
        setLoading(false)
      },
    ))
    return () => { current = false }
  }, [projectId, show, enabled, take])

  // Image operations
  const addImage = useCallback((imageData: ImageData) => take(async () => {
    const scoped = { ...imageData, projectId }
    await imageStorage.add(scoped)
    await projectStorage.touch(projectId)
    setImages(prev => [...prev, scoped])
    setCurrentImageId(current => current ?? scoped.id)
  }), [projectId, take])

  const removeImage = useCallback(async (id: string) => {
    await imageStorage.remove(id)
    await annotationStorage.removeByImageId(id)
    store.remove(id)
    const remaining = images.filter(image => image.id !== id)
    setImages(remaining)
    setCurrentImageId(current => current === id ? remaining[0]?.id ?? null : current)
  }, [images, store])

  // Label operations
  const addLabel = useCallback((label: Label) => take(async () => {
    const scoped = { ...label, projectId }
    await labelStorage.add(scoped)
    setLabels(prev => [...prev, scoped])
  }), [projectId, take])

  const updateLabel = useCallback(async (label: Label) => {
    await labelStorage.update(label)
    setLabels(prev => prev.map(lbl => lbl.id === label.id ? label : lbl))
  }, [])

  const removeLabel = useCallback(async (id: string) => {
    await labelStorage.remove(id)
    setLabels(prev => prev.filter(lbl => lbl.id !== id))
  }, [])

  // Reset all data
  const resetAll = useCallback(async (options: {
    clearAnnotations?: boolean
    clearLabels?: boolean
    clearImages?: boolean
    clearToolConfig?: boolean
  } = {}) => {
    const {
      clearAnnotations = true,
      clearLabels = true,
      clearImages = false,
      clearToolConfig = false,
    } = options

    if (clearAnnotations) await annotationStorage.clearByProject(projectId)
    if (clearLabels) await labelStorage.clearByProject(projectId)
    if (clearImages) await imageStorage.clearByProject(projectId)
    if (clearToolConfig) {
      window.localStorage.removeItem('promptMode')
      window.localStorage.removeItem('textPrompt')
      window.localStorage.removeItem('GROUP_EXPANDED_STATES')
    }

    // Reload data (this will also reinitialize default labels if they were cleared)
    await loadData()
  }, [loadData, projectId])

  return useMemo(() => ({
    images, labels, currentImageId, loading, error,
    setCurrentImageId, addImage, removeImage, addLabel, updateLabel, removeLabel, resetAll, reload: loadData,
  }), [images, labels, currentImageId, loading, error, addImage, removeImage, addLabel, updateLabel, removeLabel, resetAll, loadData])
}

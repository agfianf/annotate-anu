import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import toast from 'react-hot-toast'
import { Loader2 } from '@/components/ui/icons'
import '../App.css'
import Canvas from '../components/Canvas'
import ConfirmationModal from '../components/ConfirmationModal'
import { ImportLabelsModal } from '../components/ImportLabelsModal'
import { LeftSidebar } from '../components/LeftSidebar'
import { ReturnJobDialog } from '../components/ReturnJobDialog'
import { ModelSelector } from '../components/ModelSelector'
import { AiPanels } from '../components/annotation/AiPanels'
import { CanvasMessage, CanvasNotice, MagicHint } from '../components/annotation/CanvasMessage'
import { DeleteAllDialog } from '../components/annotation/DeleteAllDialog'
import { ImageBar } from '../components/annotation/ImageBar'
import { ImageGallery } from '../components/annotation/ImageGallery'
import { FinishSetDialog } from '../components/annotation/FinishSetDialog'
import { ApprovedNote, FinishDialog, ReturnedNote } from '../components/annotation/JobNotices'
import { JobSuggestionsDialog } from '../components/annotation/JobSuggestionsDialog'
import { JobProgress } from '../components/annotation/JobProgress'
import { LabelManager } from '../components/annotation/LabelManager'
import { OrphansDialog } from '../components/annotation/OrphansDialog'
import { OverlapsBar } from '../components/annotation/OverlapsBar'
import { PageHeader } from '../components/annotation/PageHeader'
import { PageToaster } from '../components/annotation/PageToaster'
import { ResetDialog, type ResetOptions } from '../components/annotation/ResetDialog'
import { SaveStatus } from '../components/annotation/SaveStatus'
import { SetBar } from '../components/annotation/SetBar'
import { ShortcutsHelp } from '../components/annotation/ShortcutsHelp'
import { dialogButton } from '../components/annotation/dialog-styles'
import { annotationBounds, union } from '../components/canvas/geometry'
import type { Copy, NewShape } from '../components/canvas/gestures'
import { CanvasView } from '../components/canvas/view'
import { AnnotationsSidebar } from '../components/sidebar'
import type { FilterMode } from '../components/sidebar/types'
import type { SimplifyPlace } from '../components/simplify/SimplifyDialog'
import { AIModeIndicator } from '../components/ui/AIModeIndicator'
import { Modal } from '../components/ui/Modal'
import { UnsavedChangesDialog } from '../components/ui/UnsavedChangesDialog'
import { useAnnotationActions } from '../hooks/useAnnotationActions'
import { useAppearanceSettings } from '../hooks/useAppearanceSettings'
import { imageSize, useCanvasImage } from '../hooks/useCanvasImage'
import { useImageUpload } from '../hooks/useImageUpload'
import { useJobStorage } from '../hooks/useJobStorage'
import { useJobWork } from '../hooks/useJobWork'
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts'
import { useLeaveGuard } from '../hooks/useLeaveGuard'
import { useMagicSelect } from '../hooks/useMagicSelect'
import { useModelRegistry } from '../hooks/useModelRegistry'
import { useOverlaps } from '../hooks/useOverlaps'
import { usePreview } from '../hooks/usePreview'
import { useNewShapeLabel } from '../hooks/useNewShapeLabel'
import { usePreparedImage } from '../hooks/usePreparedImage'
import { useSetWork } from '../hooks/useSetWork'
import { useImageClasses } from '../hooks/useImageClasses'
import { useSuggestions } from '../hooks/useSuggestions'
import { canUse, useTools } from '../hooks/useTools'
import { usePageTitle } from '@/hooks/usePageTitle'
import { leftOutWords } from '../lib/annotate-set'
import { DEFAULT_APPEARANCE } from '../lib/appearance'
import { copyText } from '../lib/clipboard'
import type { Detections, Outcome } from '../lib/detections'
import { isBuiltinSam3 } from '../lib/inference-client'
import { NO_SETTINGS } from '../lib/model-settings'
import { nextWhere } from '../lib/next-image'
import { isPolygon } from '../lib/simplify'
import { DEFAULT_PROJECT_ID } from '../lib/storage'
import type { Annotation, ImageData, Label, PolygonAnnotation, PromptMode } from '../types/annotations'
import { plural } from '../lib/plural'

// Loaded on demand so the export code (and its jszip dependency) stays out of the annotation route's critical path.
const ExportModal = lazy(() => import('../components/ExportModal').then(m => ({ default: m.ExportModal })))

const SimplifyDialog = lazy(() => import('../components/simplify/SimplifyDialog').then(m => ({ default: m.SimplifyDialog })))

const NOTHING_SELECTED: string[] = []
const NO_LABELS: Label[] = []
/** Below this width of the window the annotations beside the canvas would leave too little of it. */
const ROOM_FOR_SIDEBAR = 900

type Dialog =
  | { name: 'labels' | 'import' | 'reset' | 'shortcuts' | 'suggestions' }
  | { name: 'export' | 'deleteAll'; annotations: Annotation[] }
  | { name: 'removeImage'; image: ImageData }
  | { name: 'simplify'; places: SimplifyPlace[] }

function AnnotationApp() {
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as { jobId?: string; imageId?: string; setId?: string; from?: 'qc'; session?: string }
  const setId = search.setId || null
  const jobId = setId === null ? search.jobId || null : null

  const storage = useJobStorage(jobId, setId, DEFAULT_PROJECT_ID, search.imageId || null)
  const {
    isOnServer, loading, error, retry, images, labels, exportLabels, refreshLabels, currentImage, currentImageId, setCurrentImageId,
    store, loader, currentAnnotations, annotationStatus, retryAnnotations, loadAllAnnotations,
    saveState, isOnline, pendingEdits, saveNow, discardUnsaved, autoSaveConfig, setAutoSaveConfig, canEdit,
  } = storage

  const [selectedLabelId, setSelectedLabelId] = useNewShapeLabel(labels, storage.job ? String(storage.job.project_id) : storage.set.projectId ?? DEFAULT_PROJECT_ID)
  const work = useJobWork(storage.job, saveNow, search.from === 'qc' ? search.session : undefined)
  // In a set each image has a job of its own, and the next one may be open again
  const isReadOnly = setId === null ? work.isReadOnly : currentImageId !== null && !canEdit(currentImageId)
  const actions = useAnnotationActions(storage, selectedLabelId, isReadOnly)
  const models = useModelRegistry(storage.allowedModelIds)
  const selectedModel: typeof models.selectedModel | undefined = models.selectedModel

  const tools = useTools(currentImageId)
  const { tool, setTool, setPromptBoxes } = tools
  const panel = tools.panel && canUse(selectedModel, tools.panel) ? tools.panel : null
  const [promptMode, setPromptMode] = useState(() => (localStorage.getItem('promptMode') as PromptMode | null) ?? 'single')
  useEffect(() => localStorage.setItem('promptMode', promptMode), [promptMode])
  const [textPrompt, setTextPrompt] = useState('')
  const [isAutoApplying, setIsAutoApplying] = useState(false)

  const [dialog, setDialog] = useState<Dialog | null>(null)
  const closeDialog = () => setDialog(null)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => window.innerWidth < ROOM_FOR_SIDEBAR)
  const [isGalleryCollapsed, setIsGalleryCollapsed] = useState(false)
  const [appearance, setAppearance] = useAppearanceSettings()
  const { upload } = useImageUpload(images, storage.addImage)

  const { image: canvasImage, status: imageStatus, retry: retryImage } = useCanvasImage(images, currentImageId)
  const preview = usePreview(canvasImage ? null : currentImage ?? null)
  const { width, height } = canvasImage ? imageSize(canvasImage) : currentImage ?? { width: 1, height: 1 }
  const size = useMemo(() => ({ width, height }), [width, height])
  const [view] = useState(() => new CanvasView())

  // Only what exists on the image on screen can be selected, so changing image, deleting and undoing need no clean-up.
  const [selection, setSelection] = useState<{ imageId: string | null; ids: string[]; /** By the page itself, and nobody has clicked or moved a shape since. */ isGiven?: boolean }>({ imageId: null, ids: [] })
  const selectedIds = useMemo(() => {
    if (selection.imageId !== currentImageId || selection.ids.length === 0) return NOTHING_SELECTED
    const existing = new Set(currentAnnotations.map(a => a.id))
    return selection.ids.every(id => existing.has(id)) ? selection.ids : selection.ids.filter(id => existing.has(id))
  }, [selection, currentImageId, currentAnnotations])
  const deselect = useCallback(() => setSelection({ imageId: null, ids: [] }), [])
  const suggestions = useSuggestions(storage, actions, isReadOnly, deselect)
  const imageClasses = useImageClasses(isOnServer ? currentImage?.jobImageId : undefined, isReadOnly)
  /** The keys decide about the shapes first, which lie on the image, then about the class of the image. */
  const hasShapesToDecide = suggestions.onImage.length > 0
  const { choose } = suggestions
  const select = useCallback((ids: string[], isGiven = false) => {
    setSelection({ imageId: currentImageId, ids, isGiven })
    choose([])
  }, [currentImageId, choose])
  // What is selected is an annotation, so the list shows these until it is let go
  const listMode: FilterMode = selectedIds.length > 0 && suggestions.tab === 'suggested' ? 'all' : suggestions.tab
  const isDeciding = listMode === 'suggested'

  /** Keeps what a model found, and shows it. */
  const suggest = async (found: Detections): Promise<Outcome> => {
    const outcome = await actions.suggest(found)
    if (outcome.isSuggested && outcome.added > 0) suggestions.setTab('suggested')
    return outcome
  }
  const setWork = useSetWork({ setId, storage, view, select })
  usePageTitle(...(setId ? [images.length > 0 ? `Temporary set (${images.length.toLocaleString()})` : 'Temporary set', setWork.project?.name] : jobId ? [`Job ${jobId}`, work.taskName] : ['Annotate']))
  const leaving = useLeaveGuard({ pendingEdits, saveNow, discardUnsaved, goBack: setId === null ? work.goBack : setWork.goBack })
  const drawnByModels = useMemo(() => [...currentAnnotations, ...suggestions.onImage], [currentAnnotations, suggestions.onImage])

  // Have the annotations of the neighbours ready before the user goes there, then those of the thumbnails on screen, all in one request
  const [visibleImageIds, setVisibleImageIds] = useState<string[]>([])
  const index = images.findIndex(image => image.id === currentImageId)
  useEffect(() => {
    // In a set the next key often comes at once, so the neighbours do not wait for this image
    if (!isOnServer || (annotationStatus === 'loading' && setId === null) || index < 0) return
    loader.prepare([...[1, -1, 2].flatMap(step => images[index + step]?.id ?? []), ...visibleImageIds])
  }, [isOnServer, setId, loader, images, index, annotationStatus, visibleImageIds])

  // The address always leads to the image on screen
  useEffect(() => {
    if ((jobId || setId) && currentImageId && search.imageId !== currentImageId) {
      void navigate({ to: '/annotation', search: { ...search, ...(setId ? { setId } : { jobId: jobId! }), imageId: currentImageId }, replace: true })
    }
  }, [jobId, setId, currentImageId, search, navigate])

  const { add, addCopies, updateMany } = actions
  /** What was moved with the pointer is taken hold of, and the arrow keys go on with it. */
  const updateOnCanvas = useCallback((shapes: Annotation[]) => {
    setSelection(now => now.isGiven ? { ...now, isGiven: false } : now)
    updateMany(shapes)
  }, [updateMany])
  const isPrompting = panel === 'bbox-prompt'
  const latestLabel = useRef(selectedLabelId)
  useEffect(() => { latestLabel.current = selectedLabelId })
  const addShape = useCallback((shape: NewShape) => {
    // Beside the bbox prompt a rectangle is a prompt for the model, not an annotation
    if (isPrompting && shape.type === 'rectangle') {
      setPromptBoxes(boxes => [...boxes, { ...shape, labelId: latestLabel.current ?? '' }])
      return
    }
    // Selected, so that a digit gives it another label and the arrow keys move it
    if (add(shape)) select([shape.id])
  }, [add, isPrompting, setPromptBoxes, select])
  const pasteCopies = useCallback((copies: Copy[]) => {
    const prompts = isPrompting ? copies.filter(({ type }) => type === 'rectangle') : []
    prompts.forEach(addShape)
    const added = addCopies(copies.filter(copy => !prompts.includes(copy)))
    if (added.length > 0) select(added)
    return prompts.length + added.length
  }, [addCopies, addShape, isPrompting, select])

  const magic = useMagicSelect({
    image: currentImage, annotations: currentAnnotations, labelId: selectedLabelId, modelId: selectedModel?.id, onFound: actions.addDetections, onUpdate: actions.update,
  })
  // Magic Select asks SAM3 whichever model is chosen, the prompts only when it is the chosen one
  const isPromptingSam3 = (panel === 'text-prompt' || panel === 'bbox-prompt') && isBuiltinSam3(selectedModel)
  usePreparedImage(currentImage, tool === 'magic' ? 'points' : isPromptingSam3 ? 'boxes' : null)

  const goTo = (position: number) => { if (images[position]) setCurrentImageId(images[position].id) }
  const step = useCallback((by: number) => {
    const image = images[index + by]
    if (image) setCurrentImageId(image.id)
  }, [images, index, setCurrentImageId])
  // The page selects the matches of a set by itself. An arrow key must not move them before somebody takes hold of one
  const stepsByArrow = setId !== null && (isReadOnly || !!selection.isGiven || selectedIds.length === 0)
  const isEmpty = ({ id }: ImageData) => (store.has(id) ? store.get(id).length : storage.storedCounts.get(id) ?? 0) === 0
  const goToNext = (isWanted: (image: ImageData) => boolean, none: string) => {
    const next = nextWhere(images, index, isWanted)
    if (next < 0) toast(none)
    else goTo(next)
  }
  const goToEmpty = () => goToNext(isEmpty, 'No other image is without annotations')
  const goToSuggested = () => goToNext(({ id }) => suggestions.counts.has(id), 'No other image has open suggestions')
  const zoomIn = () => view.zoomBy(0.1)
  const zoomOut = () => view.zoomBy(-0.1)
  const fit = () => view.reset()
  const zoomTo = (ids: readonly string[]) => {
    const boxes = [...currentAnnotations, ...suggestions.onImage].filter(({ id }) => ids.includes(id)).map(annotationBounds)
    if (boxes.length > 0) view.show(boxes.reduce(union))
  }

  const { showPolygons, showRectangles } = appearance
  const inSight = useMemo(
    () => currentAnnotations.filter(({ type, isVisible }) => isVisible !== false && (type === 'rectangle' ? showRectangles : type === 'polygon' && showPolygons)),
    [currentAnnotations, showPolygons, showRectangles],
  )
  const overlaps = useOverlaps({ imageId: currentImageId, annotations: inSight, selectedIds, edit: actions.edit, zoomTo })

  const copyLink = async () => {
    // A set is only in this browser, so the link for others leads to the image in its job
    const linkedJob = setId === null ? jobId : currentImage?.jobId
    // The router reads quoted values as text, also when they look like a number
    const parameters = [linkedJob && `jobId="${linkedJob}"`, `imageId="${currentImageId}"`].filter(Boolean).join('&')
    try {
      await copyText(`${location.origin}/annotation?${parameters}`)
      toast.success('Annotation link copied to clipboard!')
    } catch (error) {
      console.error('Clipboard error:', error)
      toast.error('Failed to copy to clipboard')
    }
  }

  /** Loads what is still missing, so that the action covers every image. Resolves to null after telling the user why not. */
  const loadEverything = async (what: string): Promise<Annotation[] | null> => {
    const notice = toast.loading(`${what}: loading annotations...`)
    try {
      const all = await loadAllAnnotations((done, total) => toast.loading(`${what}: loading annotations (${done} / ${total})`, { id: notice }))
      toast.dismiss(notice)
      return all
    } catch {
      toast.error(`${what}: some annotations could not be loaded. Please try again.`, { id: notice })
      return null
    }
  }

  /** What a tool that cleans up every image may take away. */
  const loadEditableAnnotations = async () => (await loadAllAnnotations()).filter(({ imageId }) => canEdit(imageId))

  const openExport = async () => {
    const annotations = await loadEverything('Export')
    if (annotations?.length && refreshLabels) {
      // A shape whose label the page does not know would be exported as another class
      const existing = await refreshLabels().catch(() => null)
      if (!existing) return void toast.error('Export failed: the labels could not be loaded. Try again.')
      if (annotations.some(({ labelId }) => !existing.includes(labelId))) {
        // Who can edit is asked by the dialog about deleted labels what becomes of these, unless no label is left to give them
        if (isReadOnly || existing.length === 0) toast.error('Export failed: some annotations have a label that was deleted. Reload the page and try again.')
        return
      }
    }
    if (annotations?.length) setDialog({ name: 'export', annotations })
    else if (annotations) toast.error('There are no annotations to export yet')
  }

  const askToDeleteAll = async () => {
    const annotations = await loadEverything('Delete')
    if (annotations?.length) setDialog({ name: 'deleteAll', annotations })
    else if (annotations) toast('This job has no annotations')
  }

  const askToSimplify = () => {
    const polygons = currentAnnotations.filter(isPolygon)
    const selected = polygons.filter(({ id }) => selectedIds.includes(id))
    const places: Array<SimplifyPlace | false> = [
      selected.length > 0 && { name: selected.length === 1 ? 'Selected polygon' : `${selected.length} selected`, polygons: selected },
      { name: 'This image', polygons },
      !isOnServer && { name: 'All images', polygons: store.all().filter((a): a is PolygonAnnotation => isPolygon(a as Annotation)) },
      setId !== null && { name: 'This set', scope: { job_image_ids: images.flatMap(({ jobImageId }) => jobImageId ?? []) } },
      jobId !== null && { name: 'This job', scope: { job_ids: [Number(jobId)] } },
      jobId !== null && work.taskId !== '' && { name: 'This task', scope: { task_ids: [Number(work.taskId)] } },
      isOnServer && { name: 'Whole project', scope: {} },
    ]
    setDialog({ name: 'simplify', places: places.filter(place => place !== false) })
  }

  const reset = async (options: ResetOptions) => {
    await storage.resetAll(options)
    actions.clearHistory()
    setTool('select')
  }

  const importLabels = async (newLabels: Label[], newAnnotations: Annotation[]) => {
    for (const label of newLabels) await storage.addLabel(label)
    actions.edit(newAnnotations.map(after => ({ before: null, after })))
  }

  const isBlocked = dialog !== null || leaving.isAsking || work.question !== null || work.returning !== null || setWork.question !== null
  useKeyboardShortcuts({
    help: () => {
      if (dialog?.name === 'shortcuts') closeDialog()
      else if (!isBlocked) setDialog({ name: 'shortcuts' })
    },
    ...(isBlocked ? {} : {
      select: () => setTool('select'),
      next: () => {
        // There is no next one, so the work may be done
        if (index >= 0 && index === images.length - 1 && work.canFinish) void work.handIn(true)
        else if (index >= 0 && index === images.length - 1 && setWork.set && !setWork.isArchived) {
          if (setWork.set.can_manage) setWork.askToFinish(true)
          else toast(`That was the last image. ${setWork.set.made_by ?? 'Who made it'} or a maintainer can finish the set.`, { id: 'end-of-set' })
        }
        else goTo(index + 1)
      },
      previous: () => goTo(index - 1),
      nextEmpty: goToEmpty,
      // For a set nobody counts the suggestions of images that were not opened yet
      ...(jobId ? { nextSuggested: goToSuggested } : {}),
      zoomIn, zoomOut, fit,
      zoomToSelection: () => zoomTo(selectedIds.length > 0 ? selectedIds : suggestions.chosen),
      highlight: () => setAppearance({ ...appearance, highlightMode: !appearance.highlightMode }),
      overlaps: overlaps.toggle,
      ...(overlaps.isOn ? { nextOverlap: () => overlaps.step(1), previousOverlap: () => overlaps.step(-1) } : {}),
      sidebar: () => setIsSidebarCollapsed(collapsed => !collapsed),
    }),
    ...(isBlocked || isReadOnly ? {} : {
      rectangle: () => setTool('rectangle'),
      polygon: () => setTool('polygon'),
      magic: () => setTool('magic'),
      newShape: () => { if (tool === 'select') setTool('rectangle') },
      delete: () => {
        if (suggestions.chosen.length > 0) suggestions.rejectThese(suggestions.chosen)
        else if (selectedIds.length > 0) actions.removeMany(selectedIds)
      },
      accept: () => hasShapesToDecide ? suggestions.acceptChosen() : imageClasses.acceptFirst(),
      reject: () => hasShapesToDecide ? suggestions.rejectChosen() : imageClasses.rejectFirst(),
      undo: actions.undo,
      redo: actions.redo,
      label: position => {
        if (!labels[position]) return
        if (suggestions.chosen.length > 0) suggestions.acceptAs(labels[position].id)
        else if (selectedIds.length > 0) actions.changeLabels(selectedIds, labels[position].id)
        else setSelectedLabelId(labels[position].id)
      },
    }),
  })

  const nothingToDrawOn = loading ? 'Still loading' : !currentImage ? 'There is no image to work on' : labels.length === 0 ? 'There are no labels yet' : undefined
  const editableImages = useMemo(() => images.filter(({ id }) => canEdit(id)), [images, canEdit])
  const backToExplore = <button onClick={setWork.goBack} className={dialogButton.confirm}>Back to Explore</button>
  const message = loading ? <CanvasMessage kind="loading" title={jobId ? 'Loading job...' : setId ? 'Loading set...' : 'Loading images...'} />
    : error ? (
      <CanvasMessage kind="error" title={jobId ? 'This job could not be opened' : setId ? 'This set could not be opened' : 'The images could not be opened'}>
        <p className="max-w-prose">{error}</p>
        {setId && storage.set.isGone ? backToExplore : <button onClick={() => void retry()} className={dialogButton.confirm}>Try again</button>}
      </CanvasMessage>
    ) : currentImageId ? null
      : setId ? <CanvasMessage kind="empty" title="The images of this set are not in the project any more">{backToExplore}</CanvasMessage>
      : isOnServer ? <CanvasMessage kind="empty" title="This job has no images" />
        : <CanvasMessage kind="empty" title="Upload an image to start annotating">Use the buttons below to add files or a whole folder. They stay in this browser.</CanvasMessage>

  return (
    <div className="relative flex h-screen flex-col overflow-hidden bg-white">
      <PageHeader
        job={jobId ? {
          id: jobId, project: error ? work.project ?? null : work.project, taskId: work.taskId, taskName: work.taskName, status: work.status, readme: work.readme, onBack: leaving.leave, isFromReview: work.isFromReview,
          onFinish: work.canFinish ? () => void work.handIn(false) : undefined, onAccept: work.accept, onReturn: work.askToReturn, isBusy: work.isBusy,
        } : undefined}
        set={setId ? {
          project: setWork.project, readme: setWork.readme, name: setWork.name, images: images.length, jobs: storage.set.jobs.size, leftOut: setWork.leftOut && leftOutWords(setWork.leftOut, setWork.gone), onBack: leaving.leave,
          kept: setWork.kept, isArchived: setWork.isArchived, onFinish: setWork.set?.can_manage && !setWork.isArchived && images.length > 0 ? () => setWork.askToFinish(false) : undefined,
        } : undefined}
        exportBlocked={loading ? 'Still loading' : images.length === 0 ? 'There are no images yet' : !isOnServer && store.all().length === 0 ? 'There are no annotations to export yet' : undefined}
        importBlocked={loading ? 'Still loading' : images.length === 0 ? 'Upload the images first' : undefined}
        onExport={() => void openExport()}
        onImport={isOnServer ? undefined : () => setDialog({ name: 'import' })}
        isLoading={loading}
        onDelete={isReadOnly || setId || (jobId && images.length === 0) ? undefined : jobId ? () => void askToDeleteAll() : () => setDialog({ name: 'reset' })}
        onManageLabels={isOnServer ? undefined : () => setDialog({ name: 'labels' })}
      >
        {isOnServer && !loading && !error && (
          <SaveStatus
            saveState={saveState} annotationStatus={annotationStatus} isOnline={isOnline} config={autoSaveConfig} onConfigChange={setAutoSaveConfig}
            onSaveNow={() => { void saveNow().catch(() => {}) }}
          />
        )}
      </PageHeader>

      {work.returnedBecause && <ReturnedNote reason={work.returnedBecause} />}
      {work.isApproved && <ApprovedNote mayCorrect={work.mayCorrect} />}

      <div className="flex-1 min-h-0 flex relative">
        <LeftSidebar
          tools={tools} labels={isReadOnly ? NO_LABELS : labels} selectedLabelId={selectedLabelId} onSelectLabel={setSelectedLabelId} annotations={currentAnnotations}
          modelButton={
            <ModelSelector
              selectedModel={selectedModel} allModels={models.allModels} onSelectModel={models.selectModel} onRefresh={models.refreshModels} isLoading={isOnServer && loading}
              onOpenSettings={isOnServer ? undefined : () => void navigate({ to: '/dashboard/models' })}
            />
          }
          selectedModel={selectedModel} blocked={nothingToDrawOn} readOnly={!isReadOnly ? undefined : setId === null || setWork.job?.status === 'approved' ? 'This job is approved. A maintainer can return it.' : 'You can look at this project but not change its annotations.'}
          canUndo={actions.canUndo} canRedo={actions.canRedo} onUndo={actions.undo} onRedo={actions.redo}
          onShowShortcuts={() => setDialog({ name: 'shortcuts' })}
        >
          {panel && selectedModel && (
            <AiPanels
              panel={panel} selectedModel={selectedModel} labels={labels} selectedLabelId={selectedLabelId}
              settings={storage.modelSettings && (storage.modelSettings[selectedModel.id] ?? NO_SETTINGS)} projectId={storage.job?.project_id ?? storage.set.set?.project_id ?? null}
              currentImage={currentImage ?? null} images={editableImages}
              // With the suggestions, because they too say which images a model has been over
              loadAllAnnotations={async () => [...await loadAllAnnotations(), ...storage.suggestions.all()]}
              currentAnnotations={drawnByModels} annotationsReady={annotationStatus === 'ready'}
              promptMode={promptMode} setPromptMode={setPromptMode} onTextPromptChange={setTextPrompt} onLoadingChange={setIsAutoApplying}
              promptBoxes={tools.promptBoxes} onPromptBoxesChange={setPromptBoxes}
              onAnnotationsCreated={suggest} onClose={tools.closePanel}
            />
          )}
        </LeftSidebar>

        <main className="flex-1 min-w-0 bg-white flex flex-col">
          {currentImage ? (
            <ImageBar
              image={currentImage} number={index + 1} count={images.length} labels={isReadOnly ? NO_LABELS : labels} selectedLabelId={selectedLabelId} onSelectLabel={setSelectedLabelId} annotations={currentAnnotations}
              onPrevious={() => goTo(index - 1)} onNext={() => goTo(index + 1)} onCopyLink={() => void copyLink()}
            >
              {panel === 'text-prompt' && promptMode === 'auto-apply' && <AIModeIndicator prompt={textPrompt} isProcessing={isAutoApplying} />}
            </ImageBar>
          ) : loading && <div className="shrink-0 h-[46px] border-b border-rule" />}
          {setId && (currentImage ? <SetBar image={currentImage} work={setWork} /> : loading && <div className="h-9 shrink-0 border-b border-rule" />)}

          <div className="flex-1 min-h-0 overflow-hidden relative">
            {message ?? (currentImageId &&
              <Canvas
                view={view} imageId={currentImageId} image={canvasImage} preview={preview} imageStatus={imageStatus} onRetryImage={retryImage} imageSize={size}
                tool={tool} annotations={currentAnnotations} labels={labels} selectedLabelId={selectedLabelId} selectedIds={selectedIds}
                promptBoxes={tools.promptBoxes} appearance={appearance} overlaps={overlaps.shown} saveError={!!saveState.images.get(currentImageId)?.hasError} isReadOnly={isReadOnly} pointsOfOneOnly={!!setId}
                onStep={stepsByArrow ? step : undefined}
                suggestions={suggestions.onImage} chosenIds={suggestions.chosen} percent={suggestions.paleBelow} isDeciding={isDeciding}
                onChoose={choose} onAccept={suggestions.acceptChosen} onReject={suggestions.rejectChosen}
                onSelect={select} onAdd={addShape} onAddCopies={pasteCopies} onUpdate={updateOnCanvas} onMagicClick={magic.select}
                onDelete={actions.remove} onLabelChange={actions.changeLabel} onAttributesChange={actions.changeAttributes}
              />
            )}
            {!message && overlaps.isOn && annotationStatus !== 'error' && <OverlapsBar overlaps={overlaps} labels={labels} isReadOnly={isReadOnly} isLoading={annotationStatus === 'loading'} />}
            {!message && annotationStatus === 'error' && <CanvasNotice action={{ name: 'Try again', onClick: retryAnnotations }}>The annotations of this image could not be loaded.</CanvasNotice>}
            {!message && isOnServer && labels.length === 0 && <CanvasNotice>This project has no labels yet. Add them in the project before annotating its images.</CanvasNotice>}
            {!message && !isReadOnly && tool === 'magic' && magic.canRefine && <MagicHint />}
            {(isAutoApplying || magic.isLoading) && (
              <div role="status" className="absolute inset-0 bg-black/30 flex items-center justify-center pointer-events-none">
                <div className="flex items-center gap-3 rounded-xs bg-white px-6 py-4 font-medium text-gray-900 shadow-xl">
                  <Loader2 className="w-5 h-5 text-brand-600 animate-spin" />
                  {magic.isLoading ? 'Segmenting object...' : 'Auto-detecting objects...'}
                </div>
              </div>
            )}
            <PageToaster />
          </div>

          <ImageGallery
            images={images} currentImageId={currentImageId} store={store} stored={storage.storedCounts} suggested={suggestions.counts} unsaved={saveState.images}
            isCollapsed={isGalleryCollapsed} onToggle={() => setIsGalleryCollapsed(collapsed => !collapsed)}
            onSelect={setCurrentImageId} onVisibleChange={setVisibleImageIds}
            progress={!loading && images.length > 1 && (
              <JobProgress annotated={images.length - images.filter(isEmpty).length} total={images.length} withSuggestions={setId ? 0 : suggestions.counts.size} onNextEmpty={goToEmpty} onNextSuggested={goToSuggested} />
            )}
            local={isOnServer ? undefined : { onUpload: files => void upload(files), onRemove: image => setDialog({ name: 'removeImage', image }) }}
          />
        </main>

        <AnnotationsSidebar
          isReadOnly={isReadOnly}
          suggestions={isOnServer ? suggestions : undefined} imageClasses={isOnServer ? imageClasses : undefined} filterMode={listMode}
          onFilterChange={mode => {
            if (mode === 'suggested') deselect()
            else choose([])
            suggestions.setTab(mode)
          }}
          onDecideOnJob={() => {
            // The server counts what it has, so it gets what was decided here first
            void saveNow().catch(() => {})
            setDialog({ name: 'suggestions' })
          }}
          annotations={currentAnnotations} status={currentImage ? annotationStatus : loading ? 'loading' : 'ready'} loadAllAnnotations={loadEditableAnnotations} labels={labels}
          selectedAnnotations={selectedIds} onSelectAnnotations={select}
          isShowingOverlaps={overlaps.isOn} onToggleOverlaps={overlaps.toggle} onSimplify={askToSimplify} onDeleteAnnotation={actions.remove} onBulkDeleteAnnotations={actions.removeMany} onDeleteAnnotationsAnywhere={actions.removeAnnotations}
          onBulkChangeLabel={actions.changeLabels} onToggleAnnotationVisibility={actions.toggleOne} onBulkToggleVisibility={actions.toggleVisibility} onZoomTo={zoomTo}
          onUpdateAnnotationAttributes={actions.changeAttributes}
          isCollapsed={isSidebarCollapsed} onToggleCollapse={() => setIsSidebarCollapsed(collapsed => !collapsed)}
          appearanceSettings={appearance} onAppearanceChange={setAppearance} appearanceDefaults={DEFAULT_APPEARANCE}
          imageWidth={currentImage ? width : 0} imageHeight={currentImage ? height : 0}
        />
      </div>

      {!loading && (setId !== null || !isReadOnly) && (
        <OrphansDialog
          store={store} labels={labels} refreshLabels={refreshLabels} canEdit={canEdit}
          onDelete={orphans => {
            actions.removeAnnotations(orphans)
            toast.success(`Deleted ${plural(orphans.length, 'orphaned annotation')}`)
          }}
          onReassign={(orphans, labelId) => {
            actions.relabelAnnotations(orphans, labelId)
            toast.success(`Reassigned ${plural(orphans.length, 'annotation')}`)
          }}
        />
      )}
      {dialog?.name === 'labels' && (
        <LabelManager
          labels={labels} store={store} onClose={closeDialog} onAdd={storage.addLabel} onUpdate={storage.updateLabel} onRemove={storage.removeLabel}
          onDeleteAnnotations={actions.removeAnnotations} onRelabel={actions.relabelAnnotations}
        />
      )}
      {!isOnServer && !loading && images.length > 0 && labels.length === 0 && dialog === null && (
        <Modal isOpen onClose={() => {}} title="No Labels Available" blocking showCloseButton={false} maxWidth="md">
          <div className="text-center space-y-4">
            <p className="text-gray-800">You need to create at least one label before annotating images.</p>
            <button onClick={() => setDialog({ name: 'labels' })} className={dialogButton.confirm}>Create Labels</button>
          </div>
        </Modal>
      )}
      {dialog?.name === 'reset' && <ResetDialog onClose={closeDialog} onReset={reset} />}
      {dialog?.name === 'deleteAll' && jobId && (
        <DeleteAllDialog
          jobId={jobId} annotations={dialog.annotations} onClose={closeDialog}
          onDelete={() => {
            actions.removeAnnotations(store.all() as Annotation[])
            closeDialog()
          }}
        />
      )}
      {work.question && jobId && <FinishDialog jobId={jobId} question={work.question} images={images} onOpenImage={setCurrentImageId} onClose={work.closeQuestion} onFinish={work.finish} />}
      {setWork.question && <FinishSetDialog question={setWork.question} onOpenImage={setCurrentImageId} onClose={setWork.closeQuestion} onFinish={setWork.finish} onLeave={setWork.goBack} />}
      {dialog?.name === 'suggestions' && jobId && (
        <JobSuggestionsDialog jobId={jobId} labels={labels} percent={suggestions.percent} onPercentChange={suggestions.setPercent} onClose={closeDialog} onDecide={suggestions.decideOnJob} />
      )}
      {dialog?.name === 'simplify' && (
        <Suspense fallback={null}>
          <SimplifyDialog
            places={dialog.places} projectId={storage.job?.project_id ?? storage.set.set?.project_id} onClose={closeDialog} onUpdate={actions.updateAnywhere}
            prepare={saveNow} onChanged={ids => void suggestions.refresh(ids)}
          />
        </Suspense>
      )}
      <ReturnJobDialog job={work.returning} onClose={work.stopReturning} onReturn={work.returnJob} />
      <ShortcutsHelp isOpen={dialog?.name === 'shortcuts'} onClose={closeDialog} />
      {dialog?.name === 'export' && (
        <Suspense fallback={null}>
          <ExportModal isOpen onClose={closeDialog} images={images} annotations={dialog.annotations} labels={exportLabels} />
        </Suspense>
      )}
      <ImportLabelsModal isOpen={dialog?.name === 'import'} onClose={closeDialog} images={images} labels={labels} onImport={importLabels} />
      <ConfirmationModal
        isOpen={dialog?.name === 'removeImage'} onClose={closeDialog} isDangerous confirmText="Delete" title="Delete Image"
        message={dialog?.name === 'removeImage' ? `Delete "${dialog.image.name}"? This will also remove all its annotations.` : ''}
        onConfirm={() => { if (dialog?.name === 'removeImage') void storage.removeImage(dialog.image.id) }}
      />
      <UnsavedChangesDialog
        isOpen={leaving.isAsking} pendingCount={saveState.pending}
        onSave={leaving.saveAndLeave} onDiscard={leaving.discardAndLeave} onCancel={leaving.stay}
      />
    </div>
  )
}

/** From a set to one of its jobs the address stays on this page, but nothing of the one is meant for the other. */
export default function AnnotationPage() {
  const { setId } = useSearch({ strict: false }) as { setId?: string }
  return <AnnotationApp key={setId ?? ''} />
}

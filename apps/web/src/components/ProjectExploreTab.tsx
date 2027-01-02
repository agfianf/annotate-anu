/** The image gallery of a project: find, inspect, tag and export images. Scrolls through 10,000 and more. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { X } from '@/components/ui/icons';
import { toggleAnalytics } from '@/contexts/AnalyticsPanelContext';
import { AnalyticsPanelProvider } from '@/contexts/AnalyticsPanelProvider';
import { useExploreView } from '@/contexts/ExploreViewContext';
import { isDialogOpen } from '@/hooks/useDialog';
import { useDrawnAnnotations } from '@/hooks/useDrawnAnnotations';
import { useSidebarAggregations } from '@/hooks/useExploreFilters';
import { useExploreVisibility } from '@/hooks/useExploreVisibility';
import { useInfiniteExploreImages } from '@/hooks/useInfiniteExploreImages';
import { useModelRegistry } from '@/hooks/useModelRegistry';
import { MOST_OBJECTS_IN_SET } from '@/lib/annotate-set';
import type { NewRunStart } from '@/lib/auto-label';
import type { ReviewVerdict, SharedImage } from '@/lib/data-management-client';
import { refreshBoards } from '@/lib/board-queries';
import { tagCategoriesQuery, tagsQuery } from '@/lib/explore-queries';
import { plural } from '@/lib/format';
import { shapeOfObject } from '@/lib/object-crops';
import { projectQuery, tasksQuery } from '@/lib/queries';
import { isTyping } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { ImageDetailDialog } from './explore/ImageDetailDialog';
import { AiTagDialog } from './explore/ai/AiTagDialog';
import { ClassifyDialog } from './explore/ai/ClassifyDialog';
import { AnalyticsArea } from './explore/gallery/AnalyticsArea';
import { CreateTagDialog } from './explore/gallery/CreateTagDialog';
import { exportScopes } from './explore/gallery/exportScopes';
import { GalleryBody } from './explore/gallery/GalleryBody';
import { ReplaceTagsDialog } from './explore/gallery/ReplaceTagsDialog';
import { ReviewBar } from './explore/gallery/ReviewBar';
import { SelectionBar } from './explore/gallery/SelectionBar';
import { TagPickerDialog } from './explore/gallery/TagPickerDialog';
import { setWords } from './explore/gallery/setWords';
import { useAnnotateSet, type Wanted } from './explore/gallery/useAnnotateSet';
import { useExploreFilterState } from './explore/gallery/useExploreFilterState';
import { useImageSelection } from './explore/gallery/useImageSelection';
import { useImageViewer } from './explore/gallery/useImageViewer';
import { useLiveImages } from './explore/gallery/useLiveImages';
import { useReview } from './explore/gallery/useReview';
import { useSavedView } from './explore/gallery/useSavedView';
import { useTagActions } from './explore/gallery/useTagActions';
import { ObjectsBar } from './explore/objects/ObjectsBar';
import { ObjectsBody } from './explore/objects/ObjectsBody';
import { OpeningObject } from './explore/objects/OpeningObject';
import { useObjects, useOpenObject } from './explore/objects/useObjects';
import { UnifiedExploreSidebar } from './explore/sidebar/unified';
import { ExploreToolbar, GRID_SIZES, useGridSize } from './explore/toolbar';
import { ExportDialog } from './export';
import { PickImagesBar } from './versions/PickImagesBar';

interface ProjectExploreTabProps {
  projectId: string;
}

type Dialog = 'addTags' | 'removeTags' | 'newTag' | 'export' | 'classify' | 'autoTag';

export default function ProjectExploreTab({ projectId }: ProjectExploreTabProps) {
  const { isFullView, toggleFullView, exitFullView } = useExploreView();
  // An address with the full view comes from when that was the way to open the filters.
  const [isPanelOpen, setIsPanelOpen] = useState(isFullView);
  const { size: gridSize, setSize: setGridSize, config: gridConfig } = useGridSize();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** Chosen in the list of tags, and kept while a new one is made. */
  const [chosenTagIds, setChosenTagIds] = useState<string[]>([]);
  const closeDialog = useCallback(() => setDialog(null), []);
  /** Politely announced status text for assistive technology (G02, G05). */
  const [statusMessage, setStatusMessage] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const queryClient = useQueryClient();

  const filterState = useExploreFilterState();
  const { sidebarFilters, toolbarFilters, filters, committedFilterKey, isFiltered, handlePanelFilterUpdate, handleClearAllFilters } = filterState;

  const { data: project } = useQuery(projectQuery(projectId));
  const { data: tasks = [] } = useQuery(tasksQuery(projectId));
  const projectLabels = useMemo(() => (project?.labels ?? []).map((label) => ({ ...label, createdAt: 0 })), [project?.labels]);
  const drawnAnnotations = useDrawnAnnotations(projectId);

  // Facet counts describe the same images as the gallery (G11), so the toolbar's filters count too.
  const { imageTotal, labelCounts, tagCounts, reviewCounts, hasSuggestions, suggestionCount } = useSidebarAggregations(projectId, sidebarFilters, toolbarFilters);

  // Shapes are asked for only when they are drawn (G10). Counts come back either way.
  const visibilityState = useExploreVisibility(projectId);
  const { annotationDisplay } = visibilityState.visibility;
  const { showBboxes: includeBboxes, showPolygons: includePolygons } = annotationDisplay;

  const navigate = useNavigate();
  const { pick, mode, show } = useSearch({ strict: false }) as { pick?: 'version'; mode?: 'review'; show?: 'objects' };
  const canReview = !!project && project.user_role !== 'viewer';
  const isReviewing = mode === 'review' && canReview;
  // Choosing images and judging them is about whole images
  const isObjects = show === 'objects' && !pick && mode !== 'review';
  const objects = useObjects({ projectId, filters, isOn: isObjects });
  const openObject = isObjects ? objects.open : null;
  // While the objects are shown, the gallery is the one image that is open. Its tags and its verdict then work as they always do.
  const openImage = useMemo(() => ({ image_uids: openObject ? [openObject.image_id] : [] }), [openObject]);

  const {
    images, total, isLoading, isPlaceholderData, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch, error, nextPageError,
  } = useInfiniteExploreImages({ projectId, filters: isObjects ? openImage : filters, enabled: !!projectId && (!isObjects || !!openObject), includeBboxes, includePolygons });
  const { shown: openObjectShown, isWaiting: isObjectWaiting } = useOpenObject(objects, images);
  const marked = useMemo(() => openObjectShown && shapeOfObject(openObjectShown.object), [openObjectShown]);

  /**
   * A filter change is committed but its images have not arrived yet (G17), or the objects were shown until now, for which the gallery held nothing but the open image. Until they are there, actions that describe a set of images stay disabled.
   */
  const isPending = !isObjects && isPlaceholderData;

  /** Announced rather than only drawn (G02). */
  const resultsAnnouncement = isObjects
    ? objects.isLoading
      ? 'Loading objects.'
      : objects.error && objects.objects.length === 0
        ? 'The objects could not be loaded.'
        : `${plural(objects.total, 'object')} found in ${plural(objects.imageTotal, 'image')}.`
    : isLoading
    ? 'Loading images.'
    : error && images.length === 0
      ? 'The images could not be loaded.'
      : isPending
        ? 'Updating the images for the new filters.'
        : nextPageError
          ? 'More images could not be loaded. The ones already here still work.'
          : isFetchingNextPage
            ? 'Loading more images.'
            : `${plural(total, 'image')} found, ${images.length.toLocaleString()} loaded.`;

  const { data: allTags = [] } = useQuery(tagsQuery(projectId));
  const { data: tagCategories = [] } = useQuery(tagCategoriesQuery(projectId));

  const selection = useImageSelection({ images, total, filters, committedFilterKey, announce: setStatusMessage });
  const objectSelection = useImageSelection({ images: objects.objects, total: objects.total, filters, committedFilterKey, announce: setStatusMessage, noun: 'object' });
  const imageIds = useMemo(() => images.map(({ id }) => id), [images]);
  const chartedIds = useMemo(() => (isObjects ? [...new Set(objects.objects.map(({ image_id }) => image_id))] : imageIds), [isObjects, objects.objects, imageIds]);
  const { selectionMode, selectedImages, excludedImageIds, selectedCount, hasSelection, clearSelection } = selection;
  const selectedImageIds = useMemo(() => Array.from(selectedImages), [selectedImages]);
  // The AI dialogs work on selected images, so a visit without a selection asks for no models. They open once the models are known, or they would say that there are none.
  const { allModels, loading: areModelsLoading } = useModelRegistry(undefined, hasSelection);

  const canManage = project?.user_role === 'owner' || project?.user_role === 'maintainer';
  // A picture can be in several tasks, and only those on screen are meant
  const chosenScope = selectionMode === 'loaded' && selectedCount > 0 ? { filters: { image_uids: selectedImageIds, task_ids: filters.task_ids, job_id: filters.job_id } } : { filters, excluded_image_ids: [...excludedImageIds] };

  const [viewerImageSnapshot, setViewerImageSnapshot] = useState<SharedImage | null>(null);
  const live = useLiveImages({
    projectId, selection: selection.store, refetch, fetchNextPage,
    // For when the open image does not match the filters any more and leaves the list
    onChanged: (changed) => setViewerImageSnapshot((image) => (image && changed.get(image.id)) ?? image),
  });
  const { fetchMore } = live;
  // Every loaded image has left, and there are others that match
  const isRefilling = !isObjects && !isLoading && images.length === 0 && hasNextPage && !nextPageError;
  useEffect(() => {
    if (isRefilling && !isFetching) fetchMore();
  }, [isRefilling, isFetching, fetchMore]);

  const clearObjects = objectSelection.clearSelection;
  const toggleReview = useCallback(() => {
    clearSelection();
    clearObjects();
    void navigate({ to: '.', search: ((before: Record<string, unknown>) => ({ ...before, mode: before.mode ? undefined : 'review', show: undefined })) as never, replace: true });
  }, [clearSelection, clearObjects, navigate]);
  const showObjects = (isOn: boolean) => {
    clearSelection();
    clearObjects();
    objects.close();
    void navigate({ to: '.', search: ((before: Record<string, unknown>) => ({ ...before, show: isOn ? 'objects' : undefined, mode: undefined })) as never, replace: true });
  };
  const review = useReview({ projectId, images, isReviewing, committedFilterKey, isFilteredByVerdict: !!sidebarFilters.review?.length, live });
  const { give, giveOne, undo, seen } = review;
  const autoLabel = () => {
    const newRun: NewRunStart = { images: { which: 'chosen', scope: chosenScope } };
    // Too much for the address, and nobody shares it
    void navigate({ to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'auto-label', run: 'new' }, state: { newRun } as never });
  };

  const tagActions = useTagActions({ projectId, images, allTags, tagCategories, live, selection, onTagged: closeDialog });
  const { getTagsFromSelectedImages } = tagActions;
  const selectedTags = useMemo(
    () => (hasSelection ? getTagsFromSelectedImages() : []),
    [hasSelection, getTagsFromSelectedImages]
  );

  const viewer = useImageViewer({ projectId, images, hasNextPage: !!hasNextPage, isFetching, nextPageError, fetchNextPage: fetchMore, snapshot: viewerImageSnapshot, setSnapshot: setViewerImageSnapshot });
  const { viewerImage, currentImageIndex, openImageViewer, resumeImage, dismissResume } = viewer;

  const giveToSelection = (verdict: ReviewVerdict) => {
    if (selection.selectionScope) void review.giveAll(selection.selectionScope, verdict).then((isSaved) => isSaved && clearSelection());
    else {
      give(new Map(selectedImageIds.map((id) => [id, verdict])));
      clearSelection();
    }
  };
  // What is shown large is looked at as well
  useEffect(() => {
    if (isReviewing && viewerImage) seen.add([viewerImage]);
  }, [isReviewing, viewerImage, seen]);

  const { viewError, handleDismissViewError, handleCopyViewLink, buildShareUrl } = useSavedView({
    filterState, gridSize, setGridSize, includeBboxes, includePolygons,
  });

  /** What the button to annotate is about: the selection, or else everything that the filters find. */
  const wantedSet = (): Wanted => {
    const { search, selectedTaskIds, selectedJobId, isAnnotatedFilter: isAnnotated } = filterState;
    const words = setWords(sidebarFilters, { search, selectedTaskIds, selectedJobId, isAnnotated }, projectLabels, allTags);
    const isFew = selectionMode === 'loaded' && selectedCount > 0;
    if (isObjects && objectSelection.hasSelection) {
      const chosen = objects.objects.filter(({ id }) => objectSelection.selectedImages.has(id)).slice(0, MOST_OBJECTS_IN_SET);
      return { request: { object_ids: chosen.map(({ kind, id }) => ({ kind, id })) }, origin: { name: [plural(chosen.length, 'selected object'), words.name].filter(Boolean).join(' of '), why: words.why || 'Selected in Explore' } };
    }
    // An image without any object is not in the view of the objects
    if (isObjects) return { request: { scope: { filters: { ...filters, object_count_min: Math.max(1, filters.object_count_min ?? 0) } } }, origin: { ...words, name: words.name || 'All images with objects' } };
    return {
      // With the filters, because they say which objects on the images are asked for
      request: { scope: isFew ? { filters: { ...filters, image_uids: selectedImageIds } } : { filters, excluded_image_ids: [...excludedImageIds] } },
      origin: { ...words, name: isFew ? [plural(selectedCount, 'selected image'), words.name].filter(Boolean).join(' of ') : words.name || 'All images' },
    };
  };
  const annotateSet = useAnnotateSet({ projectId, wanted: wantedSet(), buildShareUrl });
  // Who may judge an image may also repair it
  const set = canReview && !pick ? annotateSet : undefined;

  const handleRefresh = async () => {
    setIsRefreshing(true);
    refreshBoards(queryClient, projectId);
    const result = await (isObjects ? objects.refetch() : refetch());
    setIsRefreshing(false);
    if (result.isError) toast.error(`The ${isObjects ? 'objects' : 'images'} could not be refreshed`);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isDialogOpen() || dialog || viewerImage || openObject) return;
    if (event.key === 'Escape') {
      if (hasSelection) clearSelection();
      else if (objectSelection.hasSelection) clearObjects();
      else if (set?.report) set.dismissReport();
      else if (isPanelOpen) setIsPanelOpen(false);
      else if (isReviewing) toggleReview();
      else if (isFullView) exitFullView();
      return;
    }
    if (event.altKey || isTyping(event.target)) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key !== 'a' || isReviewing || isPending || (isObjects && (!set || objects.isPending))) return;
      event.preventDefault();
      (isObjects ? objectSelection : selection).handleSelectLoaded();
      return;
    }
    const resize = (by: number) => setGridSize(GRID_SIZES[Math.min(Math.max(GRID_SIZES.indexOf(gridSize) + by, 0), GRID_SIZES.length - 1)]);
    const mark = (verdict: ReviewVerdict) => {
      if (hasSelection) return giveToSelection(verdict);
      // The tile below the pointer, or else the one with the focus
      const tile = document.querySelector('[data-image-id]:hover') ?? document.activeElement?.closest('[data-image-id]');
      const image = images.find(({ id }) => id === tile?.getAttribute('data-image-id'));
      if (image) giveOne(image, verdict);
    };
    const keys: Record<string, (() => void) | undefined> = {
      '/': () => document.querySelector<HTMLInputElement>('main input[type="search"]')?.focus(),
      f: () => setIsPanelOpen(!isPanelOpen),
      g: toggleAnalytics,
      a: visibilityState.toggleOverlays,
      h: visibilityState.toggleHighlightMode,
      '[': () => resize(-1),
      ']': () => resize(1),
      r: canReview ? toggleReview : undefined,
      z: canReview ? undo : undefined,
      1: canReview && !isPending ? () => mark('good') : undefined,
      2: canReview && !isPending ? () => mark('needs_fix') : undefined,
    };
    if (!pick && !isReviewing) keys.o = () => showObjects(!isObjects);
    if (isObjects) Object.assign(keys, { h: () => objects.showBlack(!objects.isBlack), a: undefined, z: undefined, 1: undefined, 2: undefined });
    const act = keys[key];
    if (!act || event.repeat) return;
    event.preventDefault();
    act();
  };
  const onKeyDownRef = useRef(onKeyDown);
  useEffect(() => {
    onKeyDownRef.current = onKeyDown;
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKeyDownRef.current(event);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const scope = selectionMode === 'matching'
    ? `About ${plural(selectedCount, 'image')}. Which images match is looked up again when the tags change.`
    : `${plural(selectedImages.size, 'image')} selected`;

  return (
    <AnalyticsPanelProvider projectId={projectId} isObjects={isObjects}>
      <div className="flex h-full min-h-0 max-w-full flex-col overflow-hidden bg-white">
        {pick === 'version' && canManage && <PickImagesBar projectId={projectId} count={hasSelection ? selectedCount : total} scope={chosenScope} isPending={isLoading || isPending} />}
        <ExploreToolbar
          filterState={filterState}
          results={isObjects ? { matching: objects.imageTotal, loaded: 0, isLoading: objects.isLoading, isPending: objects.isPending, isRefreshing } : { matching: total, loaded: images.length, isLoading, isPending, isRefreshing }}
          view={pick || isReviewing ? undefined : { isObjects, onChange: showObjects }}
          objects={isObjects ? { total: objects.total, imageTotal: objects.imageTotal, isBlack: objects.isBlack, onBlackChange: objects.showBlack } : undefined}
          tasks={tasks}
          gridSize={gridSize}
          onGridSizeChange={setGridSize}
          isPanelOpen={isPanelOpen}
          onTogglePanel={() => setIsPanelOpen(!isPanelOpen)}
          isFullView={isFullView}
          onToggleFullView={toggleFullView}
          showOverlays={includeBboxes || includePolygons}
          onToggleOverlays={visibilityState.toggleOverlays}
          highlight={{ display: annotationDisplay, onToggle: visibilityState.toggleHighlightMode, onDimLevel: visibilityState.setDimLevel }}
          onExport={() => setDialog('export')}
          isReviewing={isReviewing}
          onToggleReview={canReview ? toggleReview : undefined}
          reviewCounts={reviewCounts}
          allTags={allTags}
          labels={projectLabels}
          selectedCount={isObjects ? objectSelection.selectedCount : selectedCount}
          isAllMatchingSelected={selectionMode === 'matching' && excludedImageIds.size === 0}
          onSelectLoaded={selection.handleSelectLoaded}
          onSelectAllMatching={selection.handleSelectAllMatching}
          onClearSelection={selection.handleClearSelection}
          onAutoLabel={canManage ? autoLabel : undefined}
          set={set}
          sets={pick ? undefined : annotateSet}
          saving={canReview && !pick ? { projectId, filters } : undefined}
          onCopyViewLink={handleCopyViewLink}
          onRefresh={handleRefresh}
          resume={
            resumeImage && !viewerImage && !isObjects
              ? {
                  filename: resumeImage.filename,
                  onResume: () => {
                    openImageViewer(resumeImage);
                    dismissResume();
                  },
                }
              : undefined
          }
        />

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* Closed, the panel stays as a strip that opens it. On a phone it lies over the images instead of squeezing them, so there only the button above opens it. */}
          <div className={cn('h-full max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-40', !isPanelOpen && 'max-md:hidden')}>
            <UnifiedExploreSidebar
              projectId={projectId}
              filters={sidebarFilters}
              onToggleTag={filterState.toggleSidebarTag}
              onSetTagModes={filterState.setSidebarTagModes}
              onTagColorUpdated={(tagId, color) =>
                setViewerImageSnapshot((image) => image && { ...image, tags: image.tags?.map((tag) => (tag.id === tagId ? { ...tag, color } : tag)) })
              }
              canEdit={!!project && project.user_role !== 'viewer'}
              canDelete={!!project && ['owner', 'maintainer'].includes(project.user_role)}
              setIncludeMatchMode={filterState.setIncludeMatchMode}
              setExcludeMatchMode={filterState.setExcludeMatchMode}
              visibility={visibilityState}
              onImageUidsChange={filterState.setImageUids}
              onFilepathPathsChange={filterState.setSidebarFilepathPaths}
              imageTotal={imageTotal}
              isCollapsed={!isPanelOpen}
              onCollapseChange={(folded) => setIsPanelOpen(!folded)}
              projectLabels={projectLabels}
              labelCounts={labelCounts}
              tagCounts={tagCounts}
              onToggleLabel={filterState.toggleLabel}
              hasSuggestions={hasSuggestions}
              suggestionCount={suggestionCount}
              onToggleSuggestions={filterState.toggleSuggestions}
              reviewCounts={reviewCounts}
              onToggleReview={filterState.toggleReview}
              onLabelRangeChange={filterState.setLabelRange}
              drawnAnnotations={drawnAnnotations}
            />
          </div>

          <section aria-label={isObjects ? 'Objects' : 'Images'} className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {viewError && (
              <div role="status" className="flex items-start justify-between gap-3 border-b border-rule bg-amber-50 px-4 py-2 text-sm text-amber-900 sm:px-6">
                <span>{viewError}</span>
                <button type="button" onClick={handleDismissViewError} aria-label="Dismiss this message" className="shrink-0 hover:text-amber-950">
                  <X className="size-4" />
                </button>
              </div>
            )}
            <div className="sr-only" role="status" aria-live="polite">{resultsAnnouncement}</div>
            <div className="sr-only" role="status" aria-live="polite">{statusMessage}</div>

            {isObjects ? (
              <ObjectsBody projectId={projectId} objects={objects} gridSize={gridSize} choosing={objectSelection.choosing} canChoose={!!set} isFiltered={isFiltered} onClearFilters={handleClearAllFilters} onShowImages={() => showObjects(false)} />
            ) : (
              <GalleryBody
                projectId={projectId}
                isLoading={isLoading || isRefilling}
                error={error}
                onRetry={() => refetch()}
                isRetrying={isFetching}
                isPending={isPending}
                isFiltered={isFiltered}
                onClearFilters={handleClearAllFilters}
                topKey={review.topKey}
                images={images}
                choosing={isReviewing ? review.sweeping : selection.choosing}
                isReviewing={isReviewing}
                onSeen={isReviewing && !viewerImage && !isPending ? seen.add : undefined}
                openImageId={viewer.placeImageId}
                onOpen={openImageViewer}
                targetRowHeight={gridConfig.targetRowHeight}
                hasNextPage={!!hasNextPage}
                isFetchingNextPage={isFetchingNextPage}
                isFetching={isFetching}
                fetchNextPage={fetchMore}
                nextPageError={nextPageError}
                onRemoveTag={tagActions.handleRemoveTag}
                visibility={visibilityState.visibility}
                shouldShowAnnotation={drawnAnnotations.shouldShowAnnotation}
              />
            )}
            {isObjects ? set && <ObjectsBar selection={objectSelection} isPending={objects.isPending} set={set} /> : isReviewing ? (
              (images.length > 0 || review.canUndo) && <ReviewBar review={review} isPending={isPending || (isFetching && !isFetchingNextPage)} onClose={toggleReview} />
            ) : (
              <SelectionBar
                selection={selection}
                isFilterChangePending={isPending}
                hasTags={selectedTags.length > 0}
                onAddTags={() => {
                  setChosenTagIds([]);
                  setDialog('addTags');
                }}
                onAutoTag={() => setDialog('autoTag')}
                onClassify={() => setDialog('classify')}
                onRemoveTags={() => setDialog('removeTags')}
                onVerdict={canReview ? giveToSelection : undefined}
                set={set}
              />
            )}
          </section>

          <AnalyticsArea projectId={projectId} filters={filters} imageIds={chartedIds} onFilterUpdate={handlePanelFilterUpdate} />
        </div>

        {dialog === 'addTags' && (
          <TagPickerDialog
            projectId={projectId}
            mode="add"
            scope={scope}
            initialTagIds={chosenTagIds}
            isPending={tagActions.isAdding}
            onSubmit={tagActions.handleBulkAddTags}
            onCreateTag={(tagIds) => {
              setChosenTagIds(tagIds);
              setDialog('newTag');
            }}
            onClose={closeDialog}
          />
        )}
        {dialog === 'removeTags' && (
          <TagPickerDialog
            projectId={projectId}
            mode="remove"
            scope={scope}
            presentTags={selectedTags}
            isPending={tagActions.bulkUntagMutation.isPending}
            onSubmit={tagActions.handleBulkRemoveTags}
            onClose={closeDialog}
          />
        )}
        {dialog === 'newTag' && (
          <CreateTagDialog
            projectId={projectId}
            scope={scope}
            onClose={() => setDialog('addTags')}
            onCreated={({ id }) => {
              // The list stays behind it until the tags are on the images, and is there to try again if that fails
              const tagIds = [...chosenTagIds, id];
              setChosenTagIds(tagIds);
              setDialog('addTags');
              void tagActions.handleBulkAddTags(tagIds);
            }}
          />
        )}
        {dialog === 'export' && (
          <ExportDialog projectId={projectId} scopes={exportScopes(filters, selectionMode === 'loaded' ? selectedImages : new Set())} onClose={closeDialog} />
        )}
        <ReplaceTagsDialog
          pending={tagActions.pendingBulkTag}
          onConfirm={tagActions.handleConfirmBulkTag}
          onCancel={tagActions.handleCancelBulkTag}
        />
        <ClassifyDialog
          isOpen={dialog === 'classify' && !areModelsLoading}
          onClose={closeDialog}
          projectId={Number(projectId)}
          selectedImageIds={selectedImageIds}
          availableModels={allModels}
        />
        <AiTagDialog
          isOpen={dialog === 'autoTag' && !areModelsLoading}
          onClose={closeDialog}
          projectId={Number(projectId)}
          selectedImageIds={selectedImageIds}
          availableModels={allModels}
        />

        {isObjectWaiting && (!openObjectShown || !isFetching) && <OpeningObject error={error} isMissing={!isFetching && !error} onClose={objects.close} />}
        {(openObjectShown || (viewerImage && !isObjects)) && (
          <ImageDetailDialog
            {...(openObjectShown
              ? {
                  image: openObjectShown.image,
                  object: marked!,
                  images: [],
                  index: objects.openIndex,
                  matchingTotal: objects.total,
                  onClose: objects.close,
                  onShow: () => {},
                  onPrevious: () => objects.step(-1),
                  onNext: () => objects.step(1),
                  hasPrevious: objects.hasPrevious,
                  hasNext: objects.hasNext,
                  isAdvancing: isObjectWaiting || objects.isAdvancing,
                  restoreFocusTo: objects.opener,
                }
              : {
                  image: viewerImage!,
                  images,
                  index: currentImageIndex,
                  matchingTotal: total,
                  onClose: viewer.closeImageViewer,
                  onShow: viewer.showImage,
                  onPrevious: viewer.handlePreviousImage,
                  onNext: viewer.handleNextImage,
                  hasPrevious: viewer.hasPrevious,
                  hasNext: viewer.hasNext,
                  isAdvancing: viewer.isAdvancingViewer,
                  restoreFocusTo: viewer.viewerOpener,
                  placeSelector: viewer.placeImageId ? `[data-image-id="${viewer.placeImageId}"] [data-tile-control="open"]` : undefined,
                })}
            allTags={allTags}
            tagCategories={tagCategories}
            onAddTags={tagActions.handleAddTagsToImage}
            onRemoveTag={tagActions.handleRemoveTag}
            isAddTagPending={tagActions.bulkTagMutation.isPending}
            isRemoveTagPending={tagActions.removeTagMutation.isPending}
            display={annotationDisplay}
            onToggleOverlays={visibilityState.toggleOverlays}
            onToggleHighlight={visibilityState.toggleHighlightMode}
            onDimLevel={visibilityState.setDimLevel}
            shouldShowAnnotation={drawnAnnotations.shouldShowAnnotation}
            onAnnotate={viewer.handleAnnotate}
            onVerdict={canReview ? giveOne : undefined}
            onUndoVerdict={canReview ? undo : undefined}
          />
        )}
      </div>
    </AnalyticsPanelProvider>
  );
}

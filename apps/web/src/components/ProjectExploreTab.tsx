/** The image gallery of a project: find, inspect, tag and export images. Scrolls through 10,000 and more. */

import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { X } from '@/components/ui/icons';
import { AnalyticsPanelProvider } from '@/contexts/AnalyticsPanelProvider';
import { useExploreView } from '@/contexts/ExploreViewContext';
import { isDialogOpen } from '@/hooks/useDialog';
import { useDrawnAnnotations } from '@/hooks/useDrawnAnnotations';
import { useSidebarAggregations } from '@/hooks/useExploreFilters';
import { useExploreVisibility } from '@/hooks/useExploreVisibility';
import { useInfiniteExploreImages } from '@/hooks/useInfiniteExploreImages';
import { useModelRegistry } from '@/hooks/useModelRegistry';
import type { NewRunStart } from '@/lib/auto-label';
import { tagCategoriesQuery, tagsQuery } from '@/lib/explore-queries';
import { plural } from '@/lib/format';
import { projectQuery, tasksQuery } from '@/lib/queries';
import { ImageDetailDialog } from './explore';
import { AiTagDialog } from './explore/ai/AiTagDialog';
import { ClassifyDialog } from './explore/ai/ClassifyDialog';
import { AnalyticsArea } from './explore/gallery/AnalyticsArea';
import { CreateTagDialog } from './explore/gallery/CreateTagDialog';
import { exportScopes } from './explore/gallery/exportScopes';
import { GalleryBody } from './explore/gallery/GalleryBody';
import { ReplaceTagsDialog } from './explore/gallery/ReplaceTagsDialog';
import { SelectionBar } from './explore/gallery/SelectionBar';
import { TagPickerDialog } from './explore/gallery/TagPickerDialog';
import { useExploreFilterState } from './explore/gallery/useExploreFilterState';
import { useImageSelection } from './explore/gallery/useImageSelection';
import { useImageViewer } from './explore/gallery/useImageViewer';
import { useSavedView } from './explore/gallery/useSavedView';
import { useTagActions } from './explore/gallery/useTagActions';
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
  const closeDialog = useCallback(() => setDialog(null), []);
  /** Politely announced status text for assistive technology (G02, G05). */
  const [statusMessage, setStatusMessage] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const filterState = useExploreFilterState();
  const { sidebarFilters, toolbarFilters, filters, committedFilterKey, isFiltered, handlePanelFilterUpdate, handleClearAllFilters } = filterState;

  const { data: project } = useQuery(projectQuery(projectId));
  const { data: tasks = [] } = useQuery(tasksQuery(projectId));
  const projectLabels = useMemo(() => (project?.labels ?? []).map((label) => ({ ...label, createdAt: 0 })), [project?.labels]);
  const drawnAnnotations = useDrawnAnnotations(projectId);
  // Load registered models only when an AI dialog is opened, saving an API call on every Explore visit.
  const { allModels } = useModelRegistry(undefined, dialog === 'classify' || dialog === 'autoTag');

  // Facet counts describe the same images as the gallery (G11), so the toolbar's filters count too.
  const { labelCounts, hasSuggestions, suggestionCount, widthAggregation, heightAggregation, sizeAggregation } = useSidebarAggregations(projectId, sidebarFilters, toolbarFilters);

  // Shapes are asked for only when they are drawn (G10). Counts come back either way.
  const visibilityState = useExploreVisibility(projectId);
  const { annotationDisplay } = visibilityState.visibility;
  const { showBboxes: includeBboxes, showPolygons: includePolygons } = annotationDisplay;

  const {
    images, total, isLoading, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch, error, nextPageError,
  } = useInfiniteExploreImages({ projectId, filters, enabled: !!projectId, includeBboxes, includePolygons });

  /**
   * A filter change is committed but its images have not arrived yet (G17). A next-page fetch sets
   * `isFetching` too, so the test is whether the committed filters are those of the images on
   * screen; until then, actions that describe a set of images stay disabled.
   */
  const [resolvedFilterKey, setResolvedFilterKey] = useState<string | null>(null);
  if (!isFetching && resolvedFilterKey !== committedFilterKey) setResolvedFilterKey(committedFilterKey);
  const isPending = !isLoading && resolvedFilterKey !== committedFilterKey;

  /** Announced rather than only drawn (G02). */
  const resultsAnnouncement = isLoading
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
  const { selectionMode, selectedImages, excludedImageIds, gridSelectedImages, selectedCount, hasSelection } = selection;
  const selectedImageIds = useMemo(() => Array.from(selectedImages), [selectedImages]);

  const navigate = useNavigate();
  const canManage = project?.user_role === 'owner' || project?.user_role === 'maintainer';
  // A picture can be in several tasks, and only those on screen are meant
  const chosenScope = selectionMode === 'loaded' && selectedCount > 0 ? { filters: { image_uids: selectedImageIds, task_ids: filters.task_ids, job_id: filters.job_id } } : { filters, excluded_image_ids: [...excludedImageIds] };
  const { pick } = useSearch({ strict: false }) as { pick?: 'version' };
  const autoLabel = () => {
    const newRun: NewRunStart = { images: { which: 'chosen', scope: chosenScope } };
    // Too much for the address, and nobody shares it
    void navigate({ to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'auto-label', run: 'new' }, state: { newRun } as never });
  };

  const tagActions = useTagActions({ projectId, images, allTags, selection, onTagged: closeDialog });
  const { getTagsFromSelectedImages } = tagActions;
  const selectedTags = useMemo(
    () => (hasSelection ? getTagsFromSelectedImages() : []),
    [hasSelection, getTagsFromSelectedImages]
  );

  const viewer = useImageViewer({ projectId, images, hasNextPage: !!hasNextPage, isFetching, nextPageError, fetchNextPage });
  const { viewerImage, currentImageIndex, openImageViewer, resumeImage, dismissResume, setViewerImageSnapshot } = viewer;

  const { viewError, handleDismissViewError, handleCopyViewLink } = useSavedView({
    filterState, gridSize, setGridSize, includeBboxes, includePolygons,
  });

  const handleRefresh = async () => {
    setIsRefreshing(true);
    const result = await refetch();
    setIsRefreshing(false);
    if (result.isError) toast.error('The images could not be refreshed');
  };

  // Keyboard shortcuts for fast Explore navigation: Escape closes panels, `/` searches, `f` toggles filters, `a` toggles overlays, `[`/`]` steps zoom.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isDialogOpen() || viewerImage) return;
      if (event.key === 'Escape') {
        if (isPanelOpen) setIsPanelOpen(false);
        else if (isFullView) exitFullView();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;

      if (event.key === '/') {
        event.preventDefault();
        document.querySelector<HTMLInputElement>('main input[type="search"]')?.focus();
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        setIsPanelOpen((open) => !open);
      } else if (event.key === 'a' || event.key === 'A') {
        event.preventDefault();
        visibilityState.toggleOverlays();
      } else if (event.key === '[' || event.key === ']') {
        const index = GRID_SIZES.indexOf(gridSize);
        const nextIndex = event.key === '[' ? Math.max(0, index - 1) : Math.min(GRID_SIZES.length - 1, index + 1);
        if (nextIndex !== index) {
          event.preventDefault();
          setGridSize(GRID_SIZES[nextIndex]);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPanelOpen, isFullView, exitFullView, viewerImage, visibilityState, gridSize, setGridSize]);

  const scope = selectionMode === 'matching'
    ? `About ${plural(selectedCount, 'image')}. Which images match is looked up again when the tags change.`
    : `${plural(selectedImages.size, 'image')} selected`;

  return (
    <AnalyticsPanelProvider projectId={projectId} onFilterUpdate={handlePanelFilterUpdate}>
      <div className="even-borders flex h-full min-h-0 max-w-full flex-col gap-1.5 overflow-hidden">
        {pick === 'version' && canManage && <PickImagesBar projectId={projectId} count={hasSelection ? selectedCount : total} scope={chosenScope} isPending={isLoading || isPending} />}
        <ExploreToolbar
          filterState={filterState}
          results={{ matching: total, loaded: images.length, isLoading, isPending, isRefreshing }}
          tasks={tasks}
          gridSize={gridSize}
          onGridSizeChange={setGridSize}
          isPanelOpen={isPanelOpen}
          onTogglePanel={() => setIsPanelOpen(!isPanelOpen)}
          isFullView={isFullView}
          onToggleFullView={toggleFullView}
          showOverlays={includeBboxes || includePolygons}
          onToggleOverlays={visibilityState.toggleOverlays}
          onExport={() => setDialog('export')}
          allTags={allTags}
          labels={projectLabels}
          selectedCount={selectedCount}
          isAllMatchingSelected={selectionMode === 'matching' && excludedImageIds.size === 0}
          onSelectLoaded={selection.handleSelectLoaded}
          onSelectAllMatching={selection.handleSelectAllMatching}
          onClearSelection={selection.handleClearSelection}
          onAutoLabel={canManage ? autoLabel : undefined}
          onCopyViewLink={handleCopyViewLink}
          onRefresh={handleRefresh}
          resume={
            resumeImage && !viewerImage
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

        <div className="relative flex min-h-0 flex-1 gap-1.5 overflow-hidden">
          {/* Closed, the panel stays as a strip that opens it. On a phone it lies over the images instead of squeezing them, so there only the button above opens it. */}
          <div className={`h-full max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30 ${isPanelOpen ? '' : 'max-md:hidden'}`}>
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
              onWidthRangeChange={filterState.setSidebarWidthRange}
              onHeightRangeChange={filterState.setSidebarHeightRange}
              onSizeRangeChange={filterState.setSidebarSizeRange}
              onClearWidthRange={filterState.clearWidthRange}
              onClearHeightRange={filterState.clearHeightRange}
              onClearSizeRange={filterState.clearFileSizeRange}
              onFilepathPathsChange={filterState.setSidebarFilepathPaths}
              widthAggregation={widthAggregation}
              heightAggregation={heightAggregation}
              sizeAggregation={sizeAggregation}
              isCollapsed={!isPanelOpen}
              onCollapseChange={(folded) => setIsPanelOpen(!folded)}
              projectLabels={projectLabels}
              labelCounts={labelCounts}
              onToggleLabel={filterState.toggleLabel}
              hasSuggestions={hasSuggestions}
              suggestionCount={suggestionCount}
              onToggleSuggestions={filterState.toggleSuggestions}
              onLabelRangeChange={filterState.setLabelRange}
              drawnAnnotations={drawnAnnotations}
            />
          </div>

          <section aria-label="Images" className="glass-strong relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl shadow-lg">
            {viewError && (
              <div role="status" className="flex items-start justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                <span>{viewError}</span>
                <button type="button" onClick={handleDismissViewError} aria-label="Dismiss this message" className="shrink-0 hover:text-amber-950">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            <div className="sr-only" role="status" aria-live="polite">{resultsAnnouncement}</div>
            <div className="sr-only" role="status" aria-live="polite">{statusMessage}</div>

            <GalleryBody
              projectId={projectId}
              isLoading={isLoading}
              error={error}
              onRetry={() => refetch()}
              isRetrying={isFetching}
              isPending={isPending}
              isFiltered={isFiltered}
              onClearFilters={handleClearAllFilters}
              images={images}
              selectedImages={gridSelectedImages}
              onToggleImage={selection.handleToggleImage}
              onImageDoubleClick={openImageViewer}
              onOpenImage={openImageViewer}
              targetRowHeight={gridConfig.targetRowHeight}
              thumbnailSize={gridConfig.thumbnailSize}
              spacing={2}
              hasNextPage={hasNextPage}
              isFetchingNextPage={isFetchingNextPage}
              isFetching={isFetching}
              fetchNextPage={fetchNextPage}
              nextPageError={nextPageError}
              onRetryNextPage={fetchNextPage}
              onRemoveTag={tagActions.handleRemoveTag}
              visibility={visibilityState.visibility}
              shouldShowAnnotation={drawnAnnotations.shouldShowAnnotation}
            />
          </section>

          <AnalyticsArea projectId={projectId} filters={filters} onFilterUpdate={handlePanelFilterUpdate} />
        </div>

        {hasSelection && (
          <SelectionBar
            selection={selection}
            isFilterChangePending={isPending}
            hasTags={selectedTags.length > 0}
            onAddTags={() => setDialog('addTags')}
            onAutoTag={() => setDialog('autoTag')}
            onClassify={() => setDialog('classify')}
            onRemoveTags={() => setDialog('removeTags')}
          />
        )}

        {dialog === 'addTags' && (
          <TagPickerDialog
            projectId={projectId}
            mode="add"
            scope={scope}
            isPending={tagActions.isAdding}
            onSubmit={tagActions.handleBulkAddTags}
            onCreateTag={() => setDialog('newTag')}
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
          <CreateTagDialog projectId={projectId} onClose={() => setDialog('addTags')} onCreated={() => setDialog('addTags')} />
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
          isOpen={dialog === 'classify'}
          onClose={closeDialog}
          projectId={Number(projectId)}
          selectedImageIds={selectedImageIds}
          availableModels={allModels}
        />
        <AiTagDialog
          isOpen={dialog === 'autoTag'}
          onClose={closeDialog}
          projectId={Number(projectId)}
          selectedImageIds={selectedImageIds}
          availableModels={allModels}
        />

        {viewerImage && (
          <ImageDetailDialog
            image={viewerImage}
            position={currentImageIndex >= 0 ? currentImageIndex + 1 : 1}
            matchingTotal={total}
            loadedCount={images.length}
            onClose={viewer.closeImageViewer}
            onPrevious={viewer.handlePreviousImage}
            onNext={viewer.handleNextImage}
            hasPrevious={currentImageIndex > 0}
            hasNext={currentImageIndex >= 0 && (currentImageIndex < images.length - 1 || hasNextPage)}
            isAdvancing={viewer.isAdvancingViewer}
            prefetchUrls={viewer.viewerPrefetchUrls}
            allTags={allTags}
            tagCategories={tagCategories}
            onAddTags={tagActions.handleAddTagsToImage}
            onRemoveTag={tagActions.handleRemoveTag}
            isAddTagPending={tagActions.bulkTagMutation.isPending}
            isRemoveTagPending={tagActions.removeTagMutation.isPending}
            displayOptions={annotationDisplay}
            shouldShowAnnotation={drawnAnnotations.shouldShowAnnotation}
            onAnnotate={viewer.handleAnnotate}
            restoreFocusTo={viewer.viewerOpener}
          />
        )}
      </div>
    </AnalyticsPanelProvider>
  );
}

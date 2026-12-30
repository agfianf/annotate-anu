import { SidebarConfirmDialog } from './SidebarConfirmDialog';
import { getApiErrorMessage } from '@/lib/api-error';
import { useQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { ChevronLeft, Database, Layers, Lightbulb, Paintbrush, RefreshCw, Shapes, Tag, Trash2 } from '@/components/ui/icons';
import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { flushSync } from 'react-dom';
import toast from 'react-hot-toast';
import type { UseExploreVisibilityReturn } from '@/hooks/useExploreVisibility';
import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import type { UseDrawnAnnotationsReturn } from '@/hooks/useDrawnAnnotations';
import type { Label } from '@/types/annotations';
import { tagsApi, tagCategoriesApi, type NumericAggregation, type ExploreResponse, type TagCount } from '@/lib/data-management-client';
import { tagCategoriesQuery, tagsQuery } from '@/lib/explore-queries';
import { FoldedSidebar, type FoldedSection } from './FoldedSidebar';
import { UnifiedSidebarRow } from './UnifiedSidebarRow';
import { UnifiedSidebarSection } from './UnifiedSidebarSection';
import { TagCreationInline } from './TagCreationInline';
import { CategoryCreationInline } from './CategoryCreationInline';
import { CategoryConfigPanel } from './CategoryConfigPanel';
import { DisplaySection } from './DisplaySection';
import { FilterModeSelector } from './FilterModeSelector';
import { AnnotationLabelRow } from './AnnotationLabelRow';
import { FilterCheckRow } from './FilterCheckRow';
import { ImageUidSelector } from '../ImageUidSelector';
import { NumericRangeFilter } from '../NumericRangeFilter';
import { FilepathFilter } from '../FilepathFilter';

interface UnifiedExploreSidebarProps {
  projectId: string;
  canEdit?: boolean;
  canDelete?: boolean;
  onTagColorUpdated?: (tagId: string, color: string) => void;
  filters: ExploreFiltersState;
  onToggleTag: (tagId: string) => void;
  onSetTagModes: (tagIds: string[], mode: 'include' | 'exclude' | 'idle') => void;
  setIncludeMatchMode: (mode: 'AND' | 'OR') => void;
  setExcludeMatchMode: (mode: 'AND' | 'OR') => void;
  visibility: UseExploreVisibilityReturn;
  // Metadata filter handlers
  onImageUidsChange: (imageId: string[]) => void;
  onWidthRangeChange: (min: number, max: number) => void;
  onHeightRangeChange: (min: number, max: number) => void;
  onSizeRangeChange: (min: number, max: number) => void;
  /** Remove a numeric constraint outright. Without these, Reset can only widen a range to the facet's own bounds, which stays an active filter and keeps narrowing the gallery, exports and saved views. */
  onClearWidthRange?: () => void;
  onClearHeightRange?: () => void;
  onClearSizeRange?: () => void;
  onFilepathPathsChange: (paths: string[]) => void;
  // Metadata aggregations
  widthAggregation?: NumericAggregation;
  heightAggregation?: NumericAggregation;
  sizeAggregation?: NumericAggregation;
  /** The labels people draw with. */
  projectLabels: Label[];
  /** How many of the images found have each label. */
  labelCounts?: TagCount[];
  onToggleLabel: (labelId: string) => void;
  /** In percent. */
  onLabelRangeChange: (labelId: string, min: number, max: number) => void;
  /** Whether any image of the project has an open suggestion of a model. */
  hasSuggestions: boolean;
  /** How many of the images found have one. */
  suggestionCount?: number;
  onToggleSuggestions: () => void;
  drawnAnnotations: UseDrawnAnnotationsReturn;
  // Collapse state
  isCollapsed?: boolean;
  onCollapseChange?: (collapsed: boolean) => void;
}

type ActiveForm = 'tag' | 'category' | `cat-${string}` | null;

const MIN_SIDEBAR_WIDTH = 240; // 60 * 4 = 240px (w-60)
const MAX_SIDEBAR_WIDTH = 480; // 120 * 4 = 480px (w-120)
const DEFAULT_SIDEBAR_WIDTH = 288; // 72 * 4 = 288px (w-72)
const COLLAPSED_SIDEBAR_WIDTH = 48; // Collapsed width showing only icons

export function UnifiedExploreSidebar({
  projectId,
  canEdit = false,
  canDelete = false,
  onTagColorUpdated,
  filters,
  onToggleTag,
  onSetTagModes,
  setIncludeMatchMode,
  setExcludeMatchMode,
  visibility,
  onImageUidsChange,
  onWidthRangeChange,
  onHeightRangeChange,
  onSizeRangeChange,
  onClearWidthRange,
  onClearHeightRange,
  onClearSizeRange,
  onFilepathPathsChange,
  widthAggregation,
  heightAggregation,
  sizeAggregation,
  projectLabels,
  labelCounts,
  onToggleLabel,
  onLabelRangeChange,
  hasSuggestions,
  suggestionCount,
  onToggleSuggestions,
  drawnAnnotations,
  isCollapsed: controlledCollapsed,
  onCollapseChange,
}: UnifiedExploreSidebarProps) {
  const queryClient = useQueryClient();
  const [activeForm, setActiveForm] = useState<ActiveForm>(null);
  const [configPanelOpen, setConfigPanelOpen] = useState<string | null>(null);
  const [tagToDelete, setTagToDelete] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    categoryId: string;
    categoryName: string;
    tagCount: number;
  } | null>(null);

  // Collapse state (controlled or uncontrolled)
  const [internalCollapsed, setInternalCollapsed] = useState(() => {
    const saved = localStorage.getItem('exploreSidebarCollapsed');
    return saved === 'true';
  });
  const isCollapsed = controlledCollapsed ?? internalCollapsed;

  /** The section the panel was opened at from the folded strip. */
  const [startAt, setStartAt] = useState<string | null>(null);
  // Folded from outside: the next time it opens at the top again
  if (isCollapsed && startAt) setStartAt(null);

  const setFolded = (folded: boolean, section: string | null = null) => {
    flushSync(() => {
      setStartAt(section);
      if (onCollapseChange) {
        onCollapseChange(folded);
      } else {
        setInternalCollapsed(folded);
        localStorage.setItem('exploreSidebarCollapsed', folded.toString());
      }
    });
    // The button that was pressed is gone. A section takes the focus itself, once its tags are there
    if (!section) sidebarRef.current?.querySelector('button')?.focus();
  };

  // Sidebar resize state
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem('exploreSidebarWidth');
    return saved ? parseInt(saved, 10) : DEFAULT_SIDEBAR_WIDTH;
  });
  const [isResizing, setIsResizing] = useState(false);
  const sidebarRef = useRef<HTMLDivElement>(null);

  // Calculate effective width (collapsed vs expanded)
  const effectiveWidth = isCollapsed ? COLLAPSED_SIDEBAR_WIDTH : sidebarWidth;

  // Save width to localStorage when resizing stops (debounced)
  useEffect(() => {
    const timer = setTimeout(() => {
      localStorage.setItem('exploreSidebarWidth', sidebarWidth.toString());
    }, 300);
    return () => clearTimeout(timer);
  }, [sidebarWidth]);

  // Mouse handlers for resizing
  const startResizing = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  const stopResizing = useCallback(() => {
    setIsResizing(false);
  }, []);

  const resize = useCallback(
    (e: MouseEvent) => {
      if (isResizing && sidebarRef.current) {
        const newWidth = e.clientX - sidebarRef.current.getBoundingClientRect().left;
        if (newWidth >= MIN_SIDEBAR_WIDTH && newWidth <= MAX_SIDEBAR_WIDTH) {
          setSidebarWidth(newWidth);
        }
      }
    },
    [isResizing]
  );

  useEffect(() => {
    if (isResizing) {
      window.addEventListener('mousemove', resize);
      window.addEventListener('mouseup', stopResizing);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      return () => {
        window.removeEventListener('mousemove', resize);
        window.removeEventListener('mouseup', stopResizing);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
    }
  }, [isResizing, resize, stopResizing]);

  const {
    data: allTags,
    isLoading: tagsLoading,
    refetch: refetchTags,
    isRefetching: tagsRefetching,
  } = useQuery({
    ...tagsQuery(projectId),
    staleTime: 30000,
  });

  // Fetch categories with nested tags (shares the same query key & fetcher as prefetchExplore).
  const {
    data: categories,
    isLoading: categoriesLoading,
    refetch: refetchCategories,
    isRefetching: categoriesRefetching,
  } = useQuery({
    ...tagCategoriesQuery(projectId),
    staleTime: 30000,
  });

  // The API lists the tags outside of a group as one more group
  const groups = categories?.filter(({ id, name }) => id && name !== 'uncategorized');
  const ungroupedId = categories?.find(({ name }) => name === 'uncategorized')?.id;
  const uncategorizedTags = useMemo(() => (ungroupedId ? allTags?.filter(({ category_id }) => category_id === ungroupedId) : undefined), [allTags, ungroupedId]);
  const isLoading = tagsLoading || categoriesLoading;
  const isRefetching = tagsRefetching || categoriesRefetching;

  // Mutations for creating tags
  const createTagMutation = useMutation({
    mutationFn: async (data: { name: string; color: string; category_id?: string | null }) => {
      const createData = {
        name: data.name,
        color: data.color,
        category_id: data.category_id ?? undefined,
      };
      return tagsApi.create(Number(projectId), createData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] });
      queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
      setActiveForm(null);
    },
    onError: error => toast.error(getApiErrorMessage(error, 'Unable to create tag.')),
  });

  // Mutation for creating categories
  const createCategoryMutation = useMutation({
    mutationFn: async (data: { name: string; display_name: string; color: string }) =>
      tagCategoriesApi.create(Number(projectId), data),
    onError: error => toast.error(getApiErrorMessage(error, 'Unable to save changes. Please retry.')),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
      setActiveForm(null);
    },
  });

  // Mutation for deleting tags
  const deleteTagMutation = useMutation({
    mutationFn: async (tagId: string) => tagsApi.delete(Number(projectId), tagId),
    onError: error => toast.error(getApiErrorMessage(error, 'Unable to save changes. Please retry.')),
    onSuccess: (_, tagId) => {
      queryClient.invalidateQueries({ queryKey: ['sidebar-aggregations', projectId] });
      onSetTagModes([tagId], 'idle');
      setTagToDelete(null);
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] });
      queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
      // Invalidate images query to refresh tag associations on thumbnails
      queryClient.invalidateQueries({ queryKey: ['project-explore-infinite', projectId] });
    },
  });

  // Mutation for deleting categories (and their tags)
  const deleteCategoryMutation = useMutation({
    mutationFn: async (data: { categoryId: string; tagIds: string[] }) => {
      await tagCategoriesApi.delete(Number(projectId), data.categoryId, true);
    },
    onError: error => toast.error(getApiErrorMessage(error, 'Unable to save changes. Please retry.')),
    onSuccess: (_, data) => {
      queryClient.invalidateQueries({ queryKey: ['sidebar-aggregations', projectId] });
      onSetTagModes(data.tagIds, 'idle');
      queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] });
      // Invalidate images query to refresh tag associations on thumbnails
      queryClient.invalidateQueries({ queryKey: ['project-explore-infinite', projectId] });
      setDeleteConfirm(null);
    },
  });

  // Mutation for updating categories
  const updateCategoryMutation = useMutation({
    mutationFn: async (data: { categoryId: string; name?: string; color?: string }) => {
      const { categoryId, ...updateData } = data;
      return tagCategoriesApi.update(Number(projectId), categoryId, { ...updateData, ...(updateData.name ? { display_name: updateData.name } : {}) });
    },
    onError: error => toast.error(getApiErrorMessage(error, 'Unable to save changes. Please retry.')),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
      setConfigPanelOpen(null);
    },
  });

  // Mutation for updating tag color
  const updateTagColorMutation = useMutation({
    mutationFn: async (data: { tagId: string; color: string }) => {
      return tagsApi.update(Number(projectId), data.tagId, { color: data.color });
    },
    onError: error => toast.error(getApiErrorMessage(error, 'Unable to save changes. Please retry.')),
    onSuccess: (_, { tagId, color }) => {
      onTagColorUpdated?.(tagId, color);
      queryClient.setQueriesData<InfiniteData<ExploreResponse>>(
        { queryKey: ['project-explore-infinite', projectId] },
        data => data && ({
          ...data,
          pages: data.pages.map(page => ({
            ...page,
            images: page.images.map(image => image.tags?.some(tag => tag.id === tagId) ? {
              ...image,
              tags: image.tags.map(tag => tag.id === tagId ? { ...tag, color } : tag),
            } : image),
          })),
        }),
      );
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] });
      queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
    },
  });

  const handleRefresh = () => {
    refetchTags();
    refetchCategories();
  };

  // Handler for opening config panel
  const handleOpenConfig = (categoryId: string) => {
    setConfigPanelOpen(categoryId);
  };

  // Handler for closing config panel
  const handleCloseConfig = () => {
    setConfigPanelOpen(null);
  };

  // Handler for updating category
  const handleUpdateCategory = (categoryId: string, data: { name?: string; color?: string }) => {
    return updateCategoryMutation.mutateAsync({ categoryId, ...data });
  };

  // Handler for batch creating tags
  const handleBatchCreateTags = async (categoryId: string, tags: Array<{ name: string; color: string }>) => {
    const failed: Array<{ name: string; color: string }> = [];
    // Keep creation concurrency bounded and report each failed row for retry.
    for (const tag of tags) {
      try { await tagsApi.create(Number(projectId), { ...tag, category_id: categoryId }); }
      catch (error) { failed.push(tag); toast.error(getApiErrorMessage(error, `Unable to create ${tag.name}`)); }
    }
    queryClient.invalidateQueries({ queryKey: ['tags', projectId] });
    queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
    return failed;
  };

  // Handler for confirming category deletion
  const handleConfirmDeleteCategory = () => {
    if (deleteConfirm) {
      const tagIds = categories
        ?.find(cat => cat.id === deleteConfirm.categoryId)
        ?.tags?.map(tag => tag.id) || [];
      deleteCategoryMutation.mutate({
        categoryId: deleteConfirm.categoryId,
        tagIds,
      });
    }
  };

  // Get the filter mode for a category (based on all its tags)
  const getTagFilterMode = (tags: Array<{ id: string }> | undefined): 'idle' | 'include' | 'exclude' | 'mixed' => {
    if (!tags || tags.length === 0) return 'idle';

    const modes = tags.map(tag => filters.tagFilters[tag.id] || 'idle');
    const allInclude = modes.every(m => m === 'include');
    const allExclude = modes.every(m => m === 'exclude');
    const allIdle = tags.every(tag => !filters.tagFilters[tag.id] || filters.tagFilters[tag.id] === undefined);

    if (allInclude) return 'include';
    if (allExclude) return 'exclude';
    if (allIdle) return 'idle';
    return 'mixed';
  };

  // Toggle all tags in a category (tri-state cycle)
  const handleToggleCategoryFilter = (tags: Array<{ id: string }> | undefined) => {
    if (!tags || tags.length === 0) return;

    const currentMode = getTagFilterMode(tags);

    onSetTagModes(
      tags.map(tag => tag.id),
      currentMode === 'include' ? 'exclude' : currentMode === 'exclude' ? 'idle' : 'include',
    );
  };

  // Collect all tag and category IDs for bulk operations
  const handleShowAll = () => {
    const allTagIds: string[] = [];
    const allCategoryIds: string[] = [];

    // Collect uncategorized tags
    if (uncategorizedTags) {
      allTagIds.push(...uncategorizedTags.map(tag => tag.id));
    }

    // Collect categories and their tags
    if (categories) {
      categories.forEach(category => {
        if (category.id) {
          allCategoryIds.push(category.id);
          if (category.tags) {
            allTagIds.push(...category.tags.map(tag => tag.id));
          }
        }
      });
    }

    visibility.showAll(allTagIds, allCategoryIds);
  };

  const handleHideAll = () => {
    const allTagIds: string[] = [];
    const allCategoryIds: string[] = [];

    // Collect uncategorized tags
    if (uncategorizedTags) {
      allTagIds.push(...uncategorizedTags.map(tag => tag.id));
    }

    // Collect categories and their tags
    if (categories) {
      categories.forEach(category => {
        if (category.id) {
          allCategoryIds.push(category.id);
          if (category.tags) {
            allTagIds.push(...category.tags.map(tag => tag.id));
          }
        }
      });
    }

    visibility.hideAll(allTagIds, allCategoryIds);
  };

  const tagsInGroups = new Set(groups?.flatMap(({ tags = [] }) => tags.map(({ id }) => id)));
  const filteringTags = Object.keys(filters.tagFilters);
  const filteringGroupTags = filteringTags.filter((id) => tagsInGroups.has(id)).length;
  const metadataFilters = [filters.imageId?.length, filters.widthRange, filters.heightRange, filters.sizeRange, filters.filepathPaths?.length];
  // Stays while it filters, so that it can be switched off here too
  const showSuggestions = hasSuggestions || filters.hasSuggestions !== undefined;
  const sections: FoldedSection[] = [
    ...(projectLabels.length > 0 ? [{ title: 'Labels', icon: Shapes, count: projectLabels.length, active: Object.keys(filters.labelRanges).length }] : []),
    ...(showSuggestions ? [{ title: 'Suggestions', icon: Lightbulb, active: filters.hasSuggestions === undefined ? 0 : 1 }] : []),
    { title: 'Tags', icon: Tag, count: uncategorizedTags?.length, active: filteringTags.length - filteringGroupTags },
    { title: 'Tag groups', icon: Layers, count: groups?.length, active: filteringGroupTags },
    { title: 'Metadata', icon: Database, active: metadataFilters.filter(Boolean).length },
    { title: 'Display', icon: Paintbrush, active: 0 },
  ];

  return (
    <div
      ref={sidebarRef}
      className={`h-full flex-shrink-0 flex flex-col bg-white border border-gray-200 shadow-lg rounded-xl font-sans text-sm text-slate-700 relative overflow-hidden z-10 ${
        isResizing ? '' : 'transition-[width] duration-200 ease-out motion-reduce:transition-none'
      }`}
      style={{
        width: `${effectiveWidth}px`,
      }}
    >
      {isCollapsed ? (
        <FoldedSidebar sections={sections} onOpen={(section) => setFolded(false, section)} />
      ) : (
        // As wide as the open panel from the start, so that nothing wraps and moves while the panel grows
        <div className="flex min-h-0 flex-1 flex-col" style={{ width: `${sidebarWidth - 2}px` }}>
          {/* Header */}
          <div className="flex items-center justify-between px-2 py-2 border-b border-gray-200">
            <h2 className="px-1 text-sm font-semibold text-gray-900">Filters and display</h2>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setFolded(true)}
                className="p-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-md transition-colors"
                aria-label="Fold the filters"
                title="Fold the filters"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <button
                onClick={handleRefresh}
                disabled={isRefetching}
                className="p-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-md transition-colors disabled:opacity-50"
                title="Refresh the tags"
              >
                <RefreshCw className={`h-3 w-3 ${isRefetching ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Scrollable Content */}
          <div data-scroll-area className="flex-1 overflow-y-auto">
            {isLoading ? (
              <div className="flex items-center justify-center py-8">
                <RefreshCw className="h-4 w-4 text-gray-500 animate-spin" />
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {/* Match Mode Selector - shows only when tags are filtered */}
                <FilterModeSelector
                  includeMode={filters.includeMatchMode}
                  excludeMode={filters.excludeMatchMode}
                  onIncludeModeChange={setIncludeMatchMode}
                  onExcludeModeChange={setExcludeMatchMode}
                  hasIncludedTags={Object.values(filters.tagFilters).some(m => m === 'include')}
                  hasExcludedTags={Object.values(filters.tagFilters).some(m => m === 'exclude')}
                />

                {/* LABELS Section: labels of boxes and outlines */}
                {projectLabels.length > 0 && (
                  <UnifiedSidebarSection
                    title="Labels"
                    icon={Shapes}
                    isStart={startAt === 'Labels'}
                    count={projectLabels.length}
                    tooltip="Shows only images with a box or an outline of the labels you tick"
                  >
                    <div className="space-y-0.5 px-1">
                      {projectLabels.map((label) => (
                        <AnnotationLabelRow
                          key={label.id}
                          label={label}
                          count={labelCounts?.find(({ id }) => id === label.id)?.count}
                          range={filters.labelRanges[label.id]}
                          onToggle={() => onToggleLabel(label.id)}
                          onRangeChange={(min, max) => onLabelRangeChange(label.id, min, max)}
                        />
                      ))}
                    </div>
                  </UnifiedSidebarSection>
                )}

                {/* SUGGESTIONS Section: what models suggest and nobody has decided on yet */}
                {showSuggestions && (
                  <UnifiedSidebarSection title="Suggestions" icon={Lightbulb} isStart={startAt === 'Suggestions'}>
                    <div className={`mx-1 ${filters.hasSuggestions ? 'rounded-md bg-brand-50' : ''}`}>
                      <FilterCheckRow
                        name="Has open suggestions"
                        label="Only images with open suggestions"
                        count={suggestionCount}
                        isOn={!!filters.hasSuggestions}
                        onToggle={onToggleSuggestions}
                      />
                    </div>
                  </UnifiedSidebarSection>
                )}

                {/* TAGS Section (Uncategorized) */}
                <UnifiedSidebarSection
                  title="Tags"
                  icon={Tag}
                  isStart={startAt === 'Tags'}
                  count={uncategorizedTags?.length}
                  showAddButton={canEdit}
                  onAddClick={() => setActiveForm('tag')}
                  showVisibilityToggle
                  isVisible={visibility.isTagsSectionVisible(uncategorizedTags?.map(t => t.id) || [])}
                  onToggleVisibility={() => visibility.toggleTagsSection(uncategorizedTags?.map(t => t.id) || [])}
                >
                  {uncategorizedTags && uncategorizedTags.length > 0 ? (
                    <div className="space-y-0.5 max-h-96 overflow-y-auto">
                      {uncategorizedTags.map((tag) => (
                        <UnifiedSidebarRow
                          key={tag.id}
                          name={tag.name}
                          color={tag.color}
                          onColorChange={canEdit ? (color) => updateTagColorMutation.mutate({ tagId: tag.id, color }) : undefined}
                          count={tag.usage_count ?? undefined}
                          filterMode={filters.tagFilters[tag.id] || 'idle'}
                          isVisible={visibility.isTagVisible(tag.id)}
                          onToggleFilter={() => onToggleTag(tag.id)}
                          onToggleVisibility={() => visibility.toggleTag(tag.id)}
                          actions={canDelete ? [
                            {
                              label: 'Delete',
                              icon: <Trash2 className="w-3.5 h-3.5" />,
                              onClick: () => setTagToDelete(tag.id),
                              variant: 'danger',
                            },
                          ] : []}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-800 py-2 px-3">No tags outside of a group</p>
                  )}

                  {/* Inline Tag Creation Form */}
                  {activeForm === 'tag' && (
                    <TagCreationInline
                      onCreate={(name, color) => createTagMutation.mutateAsync({ name, color, category_id: null })}
                      onCancel={() => setActiveForm(null)}
                    />
                  )}
                </UnifiedSidebarSection>

                {/* TAG GROUPS Section (Categorized Tags) */}
                <UnifiedSidebarSection
                  title="Tag groups"
                  icon={Layers}
                  isStart={startAt === 'Tag groups'}
                  count={groups?.length}
                  showAddButton={canEdit}
                  onAddClick={() => setActiveForm('category')}
                  tooltip="An image can have one tag of each group. A new one replaces the old one."
                  showVisibilityToggle
                  isVisible={visibility.isLabelsSectionVisible(
                    categories?.filter(c => c.id && c.name !== 'uncategorized').map(c => c.id!) || []
                  )}
                  onToggleVisibility={() => visibility.toggleLabelsSection(
                    categories?.filter(c => c.id && c.name !== 'uncategorized').map(c => ({
                      id: c.id!,
                      tagIds: c.tags?.map(t => t.id) || []
                    })) || []
                  )}
                >
                  {categories && categories.length > 0 ? (
                    <div className="space-y-0.5 max-h-96 overflow-y-auto">
                      {categories.map((category) => {
                        // Skip virtual uncategorized category (id is null) or system uncategorized category
                        if (!category.id || category.name === 'uncategorized') return null;

                        // Store non-null category.id for type safety
                        const categoryId = category.id;

                        return (
                          <div key={categoryId} className="space-y-0.5">
                            <UnifiedSidebarRow
                              name={category.display_name || category.name}
                              color={category.color}
                              onColorChange={canEdit ? (color) => updateCategoryMutation.mutate({ categoryId, color }) : undefined}
                              count={category.tags?.length}
                              filterMode={getTagFilterMode(category.tags)}
                              isVisible={visibility.isCategoryVisible(categoryId)}
                              onToggleFilter={() => handleToggleCategoryFilter(category.tags)}
                              onToggleVisibility={() => visibility.toggleCategoryWithChildren(
                                categoryId,
                                category.tags?.map(t => t.id) || []
                              )}
                              expandable={true}
                              showAddButton={canEdit}
                              onAddClick={() => setActiveForm(`cat-${categoryId}`)}
                              showConfigButton={canEdit}
                              onConfigClick={() => handleOpenConfig(categoryId)}
                              configPanelContent={
                                configPanelOpen === categoryId ? (
                                  <CategoryConfigPanel
                                    categoryId={categoryId}
                                    category={category}
                                    projectId={projectId}
                                    onUpdate={(data) => handleUpdateCategory(categoryId, data)}
                                    onClose={handleCloseConfig}
                                    onCreateTags={(tags) => handleBatchCreateTags(categoryId, tags)}
                                  />
                                ) : undefined
                              }
                              actions={canDelete ? [
                                {
                                  label: 'Delete',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  onClick: () => setDeleteConfirm({
                                    categoryId,
                                    categoryName: category.display_name || category.name,
                                    tagCount: category.tags?.length || 0,
                                  }),
                                  variant: 'danger',
                                },
                              ] : []}
                            >
                              {/* Nested Tags */}
                              {category.tags?.map((tag) => (
                                <UnifiedSidebarRow
                                  key={tag.id}
                                  name={tag.name}
                                  color={tag.color || category.color}
                                  onColorChange={canEdit ? (color) => updateTagColorMutation.mutate({ tagId: tag.id, color }) : undefined}
                                  count={tag.usage_count ?? undefined}
                                  filterMode={filters.tagFilters[tag.id] || 'idle'}
                                  isVisible={visibility.isTagVisible(tag.id, categoryId)}
                                  onToggleFilter={() => onToggleTag(tag.id)}
                                  onToggleVisibility={() => visibility.toggleTag(tag.id)}
                                  indent={1}
                                  actions={canDelete ? [
                                    {
                                      label: 'Delete',
                                      icon: <Trash2 className="w-3.5 h-3.5" />,
                                      onClick: () => setTagToDelete(tag.id),
                                      variant: 'danger',
                                    },
                                  ] : []}
                                />
                              ))}

                              {/* Inline Tag Creation within Category */}
                              {activeForm === `cat-${categoryId}` && (
                                <div className="pl-4">
                                  <TagCreationInline
                                    onCreate={(name, color) =>
                                      createTagMutation.mutateAsync({ name, color, category_id: categoryId })
                                    }
                                    onCancel={() => setActiveForm(null)}
                                    defaultColor={category.color}
                                    categoryId={categoryId}
                                  />
                                </div>
                              )}
                            </UnifiedSidebarRow>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-800 py-2 px-3">No tag groups yet</p>
                  )}

                  {/* Inline Category Creation Form */}
                  {activeForm === 'category' && (
                    <CategoryCreationInline
                      onCreate={(name, color) =>
                        createCategoryMutation.mutateAsync({ name, display_name: name, color })
                      }
                      onCancel={() => setActiveForm(null)}
                    />
                  )}
                </UnifiedSidebarSection>

                {/* METADATA Section */}
                <UnifiedSidebarSection
                  title="Metadata"
                  icon={Database}
                  isStart={startAt === 'Metadata'}
                  showVisibilityToggle
                  isVisible={visibility.isMetadataSectionVisible()}
                  onToggleVisibility={() => visibility.toggleMetadataSection()}
                >
                  <div className="space-y-4 px-2 py-2">
                    {/* Image UID Selector */}
                    <ImageUidSelector
                      projectId={projectId}
                      selectedImageIds={filters.imageId || []}
                      onSelectionChange={onImageUidsChange}
                      isVisible={visibility.isMetadataVisible('imageId')}
                      onToggleVisibility={() => visibility.toggleMetadata('imageId')}
                      displayColor={visibility.getMetadataColor('imageId')}
                      onColorChange={(color) => visibility.setMetadataColor('imageId', color)}
                    />

                    {/* Width Filter */}
                    {widthAggregation ? (
                      <NumericRangeFilter
                        aggregation={widthAggregation}
                        currentRange={filters.widthRange ?? null}
                        onRangeChange={onWidthRangeChange}
                        onClear={onClearWidthRange}
                        unit="px"
                        isVisible={visibility.isMetadataVisible('width')}
                        onToggleVisibility={() => visibility.toggleMetadata('width')}
                        displayColor={visibility.getMetadataColor('width')}
                        onColorChange={(color) => visibility.setMetadataColor('width', color)}
                      />
                    ) : (
                      <div className="text-xs text-gray-600 py-2">
                        Width is not known for these images
                      </div>
                    )}

                    {/* Height Filter */}
                    {heightAggregation ? (
                      <NumericRangeFilter
                        aggregation={heightAggregation}
                        currentRange={filters.heightRange ?? null}
                        onRangeChange={onHeightRangeChange}
                        onClear={onClearHeightRange}
                        unit="px"
                        isVisible={visibility.isMetadataVisible('height')}
                        onToggleVisibility={() => visibility.toggleMetadata('height')}
                        displayColor={visibility.getMetadataColor('height')}
                        onColorChange={(color) => visibility.setMetadataColor('height', color)}
                      />
                    ) : (
                      <div className="text-xs text-gray-600 py-2">
                        Height is not known for these images
                      </div>
                    )}

                    {/* File Size Filter */}
                    {sizeAggregation ? (() => {
                      const sizeUnit = sizeAggregation.max_value < 1024 * 1024 ? 'KB' : 'MB';
                      return (
                        <NumericRangeFilter
                          aggregation={sizeAggregation}
                          currentRange={filters.sizeRange ?? null}
                          onRangeChange={onSizeRangeChange}
                          displayDivisor={sizeUnit === 'KB' ? 1024 : 1024 * 1024}
                          onClear={onClearSizeRange}
                          unit={sizeUnit}
                          isVisible={visibility.isMetadataVisible('fileSize')}
                          onToggleVisibility={() => visibility.toggleMetadata('fileSize')}
                          displayColor={visibility.getMetadataColor('fileSize')}
                          onColorChange={(color) => visibility.setMetadataColor('fileSize', color)}
                        />
                      );
                    })() : (
                      <div className="text-xs text-gray-600 py-2">
                        File Size is not known for these images
                      </div>
                    )}

                    {/* Filepath Filter */}
                    <FilepathFilter
                      projectId={projectId}
                      selectedPaths={filters.filepathPaths || []}
                      onSelectionChange={onFilepathPathsChange}
                      isVisible={visibility.isMetadataVisible('filepath')}
                      onToggleVisibility={() => visibility.toggleMetadata('filepath')}
                      displayColor={visibility.getMetadataColor('filepath')}
                      onColorChange={(color) => visibility.setMetadataColor('filepath', color)}
                    />
                  </div>
                </UnifiedSidebarSection>

                {/* DISPLAY Section - Annotation overlay options */}
                <UnifiedSidebarSection
                  title="Display"
                  icon={Paintbrush}
                  isStart={startAt === 'Display'}
                >
                  <DisplaySection onShowAll={handleShowAll} onHideAll={handleHideAll} visibility={visibility} drawn={drawnAnnotations} labels={projectLabels} />
                </UnifiedSidebarSection>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <SidebarConfirmDialog title="Delete tag group" pending={deleteCategoryMutation.isPending} onClose={() => setDeleteConfirm(null)}>


            {/* Content */}
            <div className="px-6 py-4">
              <p className="text-sm text-gray-700 mb-2">
                Are you sure you want to delete the tag group <span className="font-semibold">"{deleteConfirm.categoryName}"</span>?
              </p>
              {deleteConfirm.tagCount > 0 && (
                <div className="bg-red-50 border border-red-200 rounded p-3 mt-3">
                  <p className="text-sm text-red-800">
                    <strong>Warning:</strong> This will also permanently delete <strong>{deleteConfirm.tagCount} tag{deleteConfirm.tagCount !== 1 ? 's' : ''}</strong> in this group.
                  </p>
                </div>
              )}
            </div>

            {deleteCategoryMutation.error && <p role="alert" className="px-6 text-red-700">{getApiErrorMessage(deleteCategoryMutation.error, 'The tag group could not be deleted.')}</p>}
            {/* Footer */}
            <div className="px-6 py-4 bg-gray-50 rounded-b-lg flex justify-end gap-3">
              <button
                onClick={() => setDeleteConfirm(null)}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50 transition-colors"
                disabled={deleteCategoryMutation.isPending}
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDeleteCategory}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded hover:bg-red-700 transition-colors disabled:bg-red-400"
                disabled={deleteCategoryMutation.isPending}
              >
                {deleteCategoryMutation.isPending ? 'Deleting...' : 'Delete'}
              </button>
            </div>
        </SidebarConfirmDialog>
      )}
      {tagToDelete && <SidebarConfirmDialog title="Delete tag" pending={deleteTagMutation.isPending} onClose={() => setTagToDelete(null)}>
        <div className="p-6 space-y-3">
          <p>This permanently removes the tag and its image associations.</p>
          {deleteTagMutation.error && <p role="alert" className="text-red-700">{getApiErrorMessage(deleteTagMutation.error, 'Unable to delete tag.')}</p>}
          <button disabled={deleteTagMutation.isPending} onClick={() => setTagToDelete(null)} className="p-2">Cancel</button>
          <button disabled={deleteTagMutation.isPending} onClick={() => deleteTagMutation.mutate(tagToDelete)} className="p-2 text-red-700">{deleteTagMutation.isPending ? 'Deleting…' : 'Delete'}</button>
        </div>
      </SidebarConfirmDialog>}

      {/* Resize handle - disabled when collapsed */}
      {!isCollapsed && (
        <div
          className={`absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-brand-500 active:bg-brand-600 transition-colors group ${
            isResizing ? 'bg-brand-600' : 'bg-transparent'
          }`}
          onMouseDown={startResizing}
          title="Drag to resize"
        >
          <div className="absolute top-1/2 right-0 -translate-y-1/2 w-1 h-12 bg-brand-400 opacity-0 group-hover:opacity-100 transition-opacity rounded-l" />
        </div>
      )}
    </div>
  );
}

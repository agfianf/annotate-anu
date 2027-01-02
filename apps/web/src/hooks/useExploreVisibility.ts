import type { DimLevel as AnyDimLevel } from '../lib/appearance';
import { useCallback, useState } from 'react';
import { useDebouncedPersist } from './useDebouncedPersist';
import { DEFAULT_CHIP_COLOR } from '../lib/colors';

/**
 * Metadata field visibility with color support
 */
export interface MetadataFieldState {
  visible: boolean;
  color: string;
}

/**
 * All supported metadata field keys
 */
export type MetadataFieldKey = 'filename' | 'width' | 'height' | 'fileSize' | 'imageId' | 'filepath';

/**
 * Stroke width levels for annotation overlay
 */
export type StrokeWidthLevel = 'thin' | 'normal' | 'medium' | 'thick' | 'extra-thick';

/**
 * Fill opacity levels for annotation overlay
 */
export type FillOpacityLevel = 'none' | 'light' | 'medium' | 'strong' | 'solid';

/**
 * Stroke opacity levels for annotation overlay
 */
export type StrokeOpacityLevel = 'none' | 'light' | 'medium' | 'strong' | 'solid';

/** How dark the surroundings are in highlight mode, the same as on the annotation page. */
export type DimLevel = Exclude<AnyDimLevel, 'none'>;

/**
 * Annotation display options for thumbnails
 */
export interface AnnotationDisplayState {
  strokeWidth: StrokeWidthLevel;
  strokeOpacity: StrokeOpacityLevel;
  showLabels: boolean;
  showConfidence: boolean;
  showBboxes: boolean;
  showPolygons: boolean;
  fillOpacity: FillOpacityLevel;
  highlightMode: boolean;
  dimLevel: DimLevel;
  /** What was shown before both were hidden together, to be shown again. */
  hiddenOverlays?: { showBboxes: boolean; showPolygons: boolean };
}

/**
 * Visibility state for controlling what tags/attributes are displayed on thumbnails
 * This is separate from filtering - it only controls visual display
 */
export interface VisibilityState {
  version: number;
  // Tag visibility by tag_id (true = visible, false = hidden)
  tags: Record<string, boolean>;
  // Category/schema visibility (controls all tags under a category)
  categories: Record<string, boolean>;
  // Metadata field visibility with color
  metadata: Record<MetadataFieldKey, MetadataFieldState>;
  // Label/annotation visibility by label name
  labels: Record<string, boolean>;
  // Annotation display options (stroke width, labels, fill)
  annotationDisplay: AnnotationDisplayState;
}

// Until version 2 this was the default. It was stored with every field, picked or not.
const OLD_CHIP_COLOR = '#10b981';
// Until version 3 the file name was shown by default, and stored as shown in the same way. So it is hidden once, and whoever shows it again keeps it.
const VERSION = 3;

const defaultMetadataState: Record<MetadataFieldKey, MetadataFieldState> = {
  filename: { visible: false, color: DEFAULT_CHIP_COLOR },
  width: { visible: false, color: DEFAULT_CHIP_COLOR },
  height: { visible: false, color: DEFAULT_CHIP_COLOR },
  fileSize: { visible: false, color: DEFAULT_CHIP_COLOR },
  imageId: { visible: false, color: DEFAULT_CHIP_COLOR },
  filepath: { visible: false, color: DEFAULT_CHIP_COLOR },
};

const defaultAnnotationDisplay: AnnotationDisplayState = {
  strokeWidth: 'normal',
  strokeOpacity: 'solid',
  showLabels: false,
  showConfidence: false,
  showBboxes: true,
  showPolygons: true,
  fillOpacity: 'none',
  highlightMode: false,
  dimLevel: 'medium',
};

const defaultVisibility: VisibilityState = {
  version: VERSION,
  tags: {},
  categories: {},
  metadata: { ...defaultMetadataState },
  labels: {},
  annotationDisplay: { ...defaultAnnotationDisplay },
};

/** Hides boxes and polygons, or shows the ones again that were hidden this way. */
export function withOverlaysToggled(display: AnnotationDisplayState): AnnotationDisplayState {
  const { showBboxes, showPolygons } = display;
  return showBboxes || showPolygons
    ? { ...display, showBboxes: false, showPolygons: false, hiddenOverlays: { showBboxes, showPolygons } }
    : { ...display, ...(display.hiddenOverlays ?? { showBboxes: true, showPolygons: true }) };
}

/** Darkens everything but the annotations, or stops it. Hidden annotations come back for it, or the whole image would be dark. */
export function withHighlightToggled(display: AnnotationDisplayState): AnnotationDisplayState {
  const isOn = !display.highlightMode;
  const isNothingDrawn = !display.showBboxes && !display.showPolygons;
  return { ...(isOn && isNothingDrawn ? withOverlaysToggled(display) : display), highlightMode: isOn };
}

/** Choosing how dark it gets is asking for the dark. */
export function withDimLevel(display: AnnotationDisplayState, dimLevel: DimLevel): AnnotationDisplayState {
  return { ...(display.highlightMode ? display : withHighlightToggled(display)), dimLevel };
}

const STORAGE_KEY_PREFIX = 'explore-visibility-';

function getStorageKey(projectId: string): string {
  return `${STORAGE_KEY_PREFIX}${projectId}`;
}

/**
 * Migrate old boolean metadata format to new object format with colors
 */
function migrateMetadata(
  oldMetadata: Record<string, boolean | MetadataFieldState> | undefined,
  version: number
): Record<MetadataFieldKey, MetadataFieldState> {
  if (!oldMetadata) {
    return { ...defaultMetadataState };
  }

  const migrated: Record<MetadataFieldKey, MetadataFieldState> = { ...defaultMetadataState };

  for (const key of Object.keys(oldMetadata) as MetadataFieldKey[]) {
    const value = oldMetadata[key];
    if (typeof value === 'boolean') {
      // Old format: boolean - migrate to new format
      migrated[key] = {
        visible: value,
        color: DEFAULT_CHIP_COLOR,
      };
    } else if (value && typeof value === 'object' && 'visible' in value) {
      // New format: already an object
      migrated[key] = {
        visible: value.visible,
        color: !value.color || (version < 2 && value.color.toLowerCase() === OLD_CHIP_COLOR) ? DEFAULT_CHIP_COLOR : value.color,
      };
    }
  }

  if (version < 3) migrated.filename = { ...migrated.filename, visible: false };
  return migrated;
}

export function loadVisibility(projectId: string): VisibilityState {
  try {
    const stored = localStorage.getItem(getStorageKey(projectId));
    if (stored) {
      const parsed = JSON.parse(stored);
      return {
        ...defaultVisibility,
        ...parsed,
        version: VERSION,
        metadata: migrateMetadata(parsed.metadata, parsed.version ?? 1),
        annotationDisplay: {
          ...defaultAnnotationDisplay,
          ...(parsed.annotationDisplay || {}),
        },
      };
    }
  } catch (e) {
    console.warn('Failed to load visibility state from localStorage:', e);
  }
  return {
    ...defaultVisibility,
    metadata: { ...defaultMetadataState },
    annotationDisplay: { ...defaultAnnotationDisplay },
  };
}

export function useExploreVisibility(projectId: string) {
  const [visibility, setVisibility] = useState<VisibilityState>(() =>
    loadVisibility(projectId)
  );
  const [loadedProjectId, setLoadedProjectId] = useState(projectId);

  // Reload when projectId changes. Adjusting state during render (rather than
  // in an effect) re-renders before commit, so the previous project's state is
  // never persisted under the new project's key.
  if (loadedProjectId !== projectId) {
    setLoadedProjectId(projectId);
    setVisibility(loadVisibility(projectId));
  }

  // Persist to localStorage on change (trailing debounce, flushed on hide/unmount)
  useDebouncedPersist(getStorageKey(projectId), visibility, 300);

  /**
   * Toggle visibility for a specific tag
   */
  const toggleTag = useCallback((tagId: string) => {
    setVisibility((prev) => ({
      ...prev,
      tags: {
        ...prev.tags,
        [tagId]: prev.tags[tagId] === false ? true : false,
      },
    }));
  }, []);

  /**
   * Set visibility for a specific tag
   */
  const setTagVisibility = useCallback((tagId: string, visible: boolean) => {
    setVisibility((prev) => ({
      ...prev,
      tags: {
        ...prev.tags,
        [tagId]: visible,
      },
    }));
  }, []);

  /**
   * Toggle visibility for a category (affects all tags in that category)
   */
  const toggleCategory = useCallback((categoryId: string) => {
    setVisibility((prev) => ({
      ...prev,
      categories: {
        ...prev.categories,
        [categoryId]: prev.categories[categoryId] === false ? true : false,
      },
    }));
  }, []);

  /**
   * Set visibility for a category
   */
  const setCategoryVisibility = useCallback((categoryId: string, visible: boolean) => {
    setVisibility((prev) => ({
      ...prev,
      categories: {
        ...prev.categories,
        [categoryId]: visible,
      },
    }));
  }, []);

  /**
   * Toggle visibility for a metadata field
   */
  const toggleMetadata = useCallback((field: MetadataFieldKey) => {
    setVisibility((prev) => ({
      ...prev,
      metadata: {
        ...prev.metadata,
        [field]: {
          ...prev.metadata[field],
          visible: !prev.metadata[field].visible,
        },
      },
    }));
  }, []);

  /**
   * Set color for a metadata field
   */
  const setMetadataColor = useCallback((field: MetadataFieldKey, color: string) => {
    setVisibility((prev) => ({
      ...prev,
      metadata: {
        ...prev.metadata,
        [field]: {
          ...prev.metadata[field],
          color,
        },
      },
    }));
  }, []);

  /**
   * Get color for a metadata field
   */
  const getMetadataColor = useCallback(
    (field: MetadataFieldKey): string => {
      return visibility.metadata[field]?.color || DEFAULT_CHIP_COLOR;
    },
    [visibility]
  );

  /**
   * Toggle visibility for a label
   */
  const toggleLabel = useCallback((labelName: string) => {
    setVisibility((prev) => ({
      ...prev,
      labels: {
        ...prev.labels,
        [labelName]: prev.labels[labelName] === false ? true : false,
      },
    }));
  }, []);

  /**
   * Set visibility for a label
   */
  const setLabelVisibility = useCallback((labelName: string, visible: boolean) => {
    setVisibility((prev) => ({
      ...prev,
      labels: {
        ...prev.labels,
        [labelName]: visible,
      },
    }));
  }, []);

  /**
   * Check if a tag is visible
   * Returns true if not explicitly set to false (default is visible)
   */
  const isTagVisible = useCallback(
    (tagId: string, categoryId?: string): boolean => {
      // Check category visibility first (if provided)
      if (categoryId && visibility.categories[categoryId] === false) {
        return false;
      }
      // Check individual tag visibility
      return visibility.tags[tagId] !== false;
    },
    [visibility]
  );

  /**
   * Check if a category is visible
   */
  const isCategoryVisible = useCallback(
    (categoryId: string): boolean => {
      return visibility.categories[categoryId] !== false;
    },
    [visibility]
  );

  /**
   * Check if a label is visible
   */
  const isLabelVisible = useCallback(
    (labelName: string): boolean => {
      return visibility.labels[labelName] !== false;
    },
    [visibility]
  );

  /**
   * Check if metadata field is visible
   */
  const isMetadataVisible = useCallback(
    (field: MetadataFieldKey): boolean => {
      return visibility.metadata[field]?.visible ?? false;
    },
    [visibility]
  );

  /**
   * Set stroke width for annotation overlay
   */
  const setStrokeWidth = useCallback((level: StrokeWidthLevel) => {
    setVisibility((prev) => ({
      ...prev,
      annotationDisplay: {
        ...prev.annotationDisplay,
        strokeWidth: level,
      },
    }));
  }, []);

  /**
   * Toggle show labels on annotations
   */
  const toggleShowLabels = useCallback(() => {
    setVisibility((prev) => ({
      ...prev,
      annotationDisplay: {
        ...prev.annotationDisplay,
        showLabels: !prev.annotationDisplay.showLabels,
      },
    }));
  }, []);

  /**
   * Toggle show bboxes
   */
  const toggleShowBboxes = useCallback(() => {
    setVisibility((prev) => ({
      ...prev,
      annotationDisplay: {
        ...prev.annotationDisplay,
        showBboxes: !prev.annotationDisplay.showBboxes,
      },
    }));
  }, []);

  /**
   * Toggle show polygons
   */
  const toggleShowPolygons = useCallback(() => {
    setVisibility((prev) => ({
      ...prev,
      annotationDisplay: {
        ...prev.annotationDisplay,
        showPolygons: !prev.annotationDisplay.showPolygons,
      },
    }));
  }, []);

  /**
   * Hide boxes and polygons in one click or keystroke, and bring back the ones that were shown.
   */
  const toggleOverlays = useCallback(() => {
    setVisibility((prev) => ({ ...prev, annotationDisplay: withOverlaysToggled(prev.annotationDisplay) }));
  }, []);

  /**
   * Set fill opacity level
   */
  const setFillOpacity = useCallback((level: FillOpacityLevel) => {
    setVisibility((prev) => ({
      ...prev,
      annotationDisplay: {
        ...prev.annotationDisplay,
        fillOpacity: level,
      },
    }));
  }, []);

  const toggleHighlightMode = useCallback(() => {
    setVisibility((prev) => ({ ...prev, annotationDisplay: withHighlightToggled(prev.annotationDisplay) }));
  }, []);

  const setDimLevel = useCallback((level: DimLevel) => {
    setVisibility((prev) => ({ ...prev, annotationDisplay: withDimLevel(prev.annotationDisplay, level) }));
  }, []);

  /**
   * Toggle show confidence percentages on annotation labels
   */
  const toggleShowConfidence = useCallback(() => {
    setVisibility((prev) => ({
      ...prev,
      annotationDisplay: {
        ...prev.annotationDisplay,
        showConfidence: !prev.annotationDisplay.showConfidence,
      },
    }));
  }, []);

  /**
   * Set stroke opacity level for annotation outlines
   */
  const setStrokeOpacity = useCallback((level: StrokeOpacityLevel) => {
    setVisibility((prev) => ({
      ...prev,
      annotationDisplay: {
        ...prev.annotationDisplay,
        strokeOpacity: level,
      },
    }));
  }, []);

  // ============================================
  // SECTION-LEVEL & CASCADING VISIBILITY TOGGLES
  // ============================================

  /**
   * Toggle visibility for a category AND cascade to all its child tags.
   * This syncs the visibility state of all children with the parent.
   */
  const toggleCategoryWithChildren = useCallback(
    (categoryId: string, tagIds: string[]) => {
      setVisibility((prev) => {
        // Determine new state: if category is currently visible (or not set), hide it; otherwise show it
        const newCategoryVisible = prev.categories[categoryId] === false ? true : false;
        const newTags = { ...prev.tags };
        tagIds.forEach((id) => {
          newTags[id] = newCategoryVisible;
        });
        return {
          ...prev,
          categories: { ...prev.categories, [categoryId]: newCategoryVisible },
          tags: newTags,
        };
      });
    },
    []
  );

  /**
   * Toggle visibility for all uncategorized tags (TAGS section).
   * If any tag is visible, hide all; otherwise show all.
   */
  const toggleTagsSection = useCallback((tagIds: string[]) => {
    setVisibility((prev) => {
      // Check if any tag is visible (not explicitly set to false)
      const anyVisible = tagIds.some((id) => prev.tags[id] !== false);
      const newTags = { ...prev.tags };
      tagIds.forEach((id) => {
        newTags[id] = !anyVisible;
      });
      return { ...prev, tags: newTags };
    });
  }, []);

  /**
   * Toggle visibility for all categories and their child tags (LABELS section).
   * If any category is visible, hide all; otherwise show all.
   */
  const toggleLabelsSection = useCallback(
    (categories: Array<{ id: string; tagIds: string[] }>) => {
      setVisibility((prev) => {
        // Check if any category is visible (not explicitly set to false)
        const anyVisible = categories.some(
          (cat) => prev.categories[cat.id] !== false
        );
        const newCategories = { ...prev.categories };
        const newTags = { ...prev.tags };
        categories.forEach((cat) => {
          newCategories[cat.id] = !anyVisible;
          cat.tagIds.forEach((tagId) => {
            newTags[tagId] = !anyVisible;
          });
        });
        return { ...prev, categories: newCategories, tags: newTags };
      });
    },
    []
  );

  /** Writes every detail on the images, or none once all of them are there. */
  const toggleMetadataSection = useCallback(() => {
    setVisibility((prev) => {
      const fields = Object.keys(defaultMetadataState) as MetadataFieldKey[];
      const visible = fields.some((field) => !prev.metadata[field]?.visible);
      return { ...prev, metadata: Object.fromEntries(fields.map((field) => [field, { ...prev.metadata[field], visible }])) as VisibilityState['metadata'] };
    });
  }, []);

  /**
   * Check visibility state for TAGS section (uncategorized tags).
   * Returns true if all visible, false if all hidden, 'partial' if mixed.
   */
  const isTagsSectionVisible = useCallback(
    (tagIds: string[]): boolean | 'partial' => {
      if (tagIds.length === 0) return true;
      const visibleCount = tagIds.filter((id) => visibility.tags[id] !== false).length;
      if (visibleCount === tagIds.length) return true;
      if (visibleCount === 0) return false;
      return 'partial';
    },
    [visibility]
  );

  /**
   * Check visibility state for LABELS section (all categories).
   * Returns true if all visible, false if all hidden, 'partial' if mixed.
   */
  const isLabelsSectionVisible = useCallback(
    (categoryIds: string[]): boolean | 'partial' => {
      if (categoryIds.length === 0) return true;
      const visibleCount = categoryIds.filter(
        (id) => visibility.categories[id] !== false
      ).length;
      if (visibleCount === categoryIds.length) return true;
      if (visibleCount === 0) return false;
      return 'partial';
    },
    [visibility]
  );

  /**
   * Check visibility state for METADATA section.
   * Returns true if all visible, false if all hidden, 'partial' if mixed.
   */
  const isMetadataSectionVisible = useCallback((): boolean | 'partial' => {
    const fields: MetadataFieldKey[] = ['filename', 'width', 'height', 'fileSize', 'imageId', 'filepath'];
    const visibleCount = fields.filter((f) => visibility.metadata[f]?.visible).length;
    if (visibleCount === fields.length) return true;
    if (visibleCount === 0) return false;
    return 'partial';
  }, [visibility]);

  return {
    visibility,
    setVisibility,
    // Tag operations
    toggleTag,
    setTagVisibility,
    isTagVisible,
    // Category operations
    toggleCategory,
    setCategoryVisibility,
    isCategoryVisible,
    // Metadata operations
    toggleMetadata,
    isMetadataVisible,
    setMetadataColor,
    getMetadataColor,
    // Label operations
    toggleLabel,
    setLabelVisibility,
    isLabelVisible,
    // Annotation display operations
    setStrokeWidth,
    setStrokeOpacity,
    toggleShowLabels,
    toggleShowConfidence,
    toggleShowBboxes,
    toggleShowPolygons,
    toggleOverlays,
    setFillOpacity,
    toggleHighlightMode,
    setDimLevel,
    // Section-level & cascading visibility toggles
    toggleCategoryWithChildren,
    toggleTagsSection,
    toggleLabelsSection,
    toggleMetadataSection,
    isTagsSectionVisible,
    isLabelsSectionVisible,
    isMetadataSectionVisible,
  };
}

export type UseExploreVisibilityReturn = ReturnType<typeof useExploreVisibility>;

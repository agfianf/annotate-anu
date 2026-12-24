/** Which boxes and outlines are drawn on the images of the gallery. It never changes which images are found, counted or exported. */

import { useCallback, useState } from 'react';
import { useDebouncedPersist } from './useDebouncedPersist';

/**
 * True when a shape should be drawn. Takes its label and its confidence from 0 to 1. A shape without
 * a confidence was drawn by a person, so no minimum hides it.
 */
export type AnnotationVisibilityPredicate = (labelId?: string, confidence?: number) => boolean;

interface DrawnAnnotations {
  hiddenLabels: string[];
  /** In percent. */
  minConfidence: number;
}

const storageKey = (projectId: string) => `annotation-filters-${projectId}`;

function load(projectId: string): DrawnAnnotations {
  try {
    const { hiddenLabels, minConfidence, labelFilters = {} } = JSON.parse(localStorage.getItem(storageKey(projectId)) ?? '{}');
    return {
      // Up to December 2026 every label had an entry of its own.
      hiddenLabels: hiddenLabels ?? Object.keys(labelFilters).filter((id) => labelFilters[id].isVisible === false),
      minConfidence: minConfidence ?? 0,
    };
  } catch {
    return { hiddenLabels: [], minConfidence: 0 };
  }
}

export function useDrawnAnnotations(projectId: string) {
  const [drawn, setDrawn] = useState(() => load(projectId));
  const [loadedProjectId, setLoadedProjectId] = useState(projectId);
  if (loadedProjectId !== projectId) {
    setLoadedProjectId(projectId);
    setDrawn(load(projectId));
  }
  useDebouncedPersist(storageKey(projectId), drawn, 300);

  const { hiddenLabels, minConfidence } = drawn;
  const toggleLabel = (labelId: string) =>
    setDrawn((prev) => ({
      ...prev,
      hiddenLabels: prev.hiddenLabels.includes(labelId)
        ? prev.hiddenLabels.filter((id) => id !== labelId)
        : [...prev.hiddenLabels, labelId],
    }));
  const setMinConfidence = (percent: number) => setDrawn((prev) => ({ ...prev, minConfidence: percent }));

  const shouldShowAnnotation = useCallback<AnnotationVisibilityPredicate>(
    (labelId, confidence) =>
      !(labelId && hiddenLabels.includes(labelId)) && (confidence == null || confidence * 100 >= minConfidence),
    [hiddenLabels, minConfidence]
  );

  return { hiddenLabels, minConfidence, toggleLabel, setMinConfidence, shouldShowAnnotation };
}

export type UseDrawnAnnotationsReturn = ReturnType<typeof useDrawnAnnotations>;

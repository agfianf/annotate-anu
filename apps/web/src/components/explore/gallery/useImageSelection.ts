/** Which images the next action applies to: some loaded ones, or everything that matches the filters. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ImageSelectionScope, SharedImage } from '@/lib/data-management-client';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';

interface ImageSelectionOptions {
  images: SharedImage[];
  total: number;
  filters: ImageFilterContract;
  committedFilterKey: string;
  /** Says a change aloud for screen readers. */
  announce: (message: string) => void;
}

export function useImageSelection({ images, total, filters, committedFilterKey, announce }: ImageSelectionOptions) {
  /**
   * Selection has two scopes, and the difference is not cosmetic (G05).
   *
   * `loaded` holds explicit image ids — only images the client has actually fetched, which is what
   * the old "Select All" button did while claiming to select everything.
   *
   * `matching` means "every image the current filters select, minus these exclusions". The ids are
   * never materialised in the browser: bulk endpoints take the filter scope and resolve it
   * **when the request arrives**, so an image that started matching after the user pressed the
   * button is included and one that stopped matching is not. Every label and confirmation below
   * has to describe that rule rather than implying a frozen set.
   */
  const [selectionMode, setSelectionMode] = useState<'loaded' | 'matching'>('loaded');
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set());
  const [excludedImageIds, setExcludedImageIds] = useState<Set<string>>(new Set());
  /** Anchor for Shift-range selection, held as a stable image id rather than an index. */
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const clearSelection = useCallback(() => {
    setSelectionMode('loaded');
    setSelectedImages(new Set());
    setExcludedImageIds(new Set());
    setSelectionAnchorId(null);
  }, []);

  // A filter change invalidates the selection: the ids no longer describe "what is on screen",
  // and a scope selection would resolve against filters the user has moved away from. Announce it
  // rather than silently emptying the bar (G05).
  const previousFilterKeyRef = useRef(committedFilterKey);
  useEffect(() => {
    if (previousFilterKeyRef.current === committedFilterKey) return;
    previousFilterKeyRef.current = committedFilterKey;
    const hadSelection = selectionMode === 'matching' || selectedImages.size > 0;
    clearSelection();
    if (hadSelection) {
      announce('Filters changed, so the image selection was cleared.');
    }
  }, [committedFilterKey, selectionMode, selectedImages.size, clearSelection, announce]);

  // Handlers
  /**
   * Shift-range selection (G05). The grid's `onToggleImage` carries only an image id, so the
   * modifier is read from the event that is about to produce the toggle: a capture-phase listener
   * records `shiftKey` immediately before the handler runs. Ranges are resolved through stable
   * image ids, never through row or tile indices, so a range stays correct across re-flow.
   */
  const shiftHeldRef = useRef(false);
  useEffect(() => {
    const record = (event: MouseEvent | PointerEvent | KeyboardEvent) => {
      shiftHeldRef.current = event.shiftKey;
    };
    window.addEventListener('pointerdown', record, true);
    window.addEventListener('mousedown', record, true);
    window.addEventListener('keydown', record, true);
    return () => {
      window.removeEventListener('pointerdown', record, true);
      window.removeEventListener('mousedown', record, true);
      window.removeEventListener('keydown', record, true);
    };
  }, []);

  const handleSelectLoaded = useCallback(() => {
    setSelectionMode('loaded');
    setExcludedImageIds(new Set());
    setSelectedImages(new Set(images.map((img) => img.id)));
    announce(`${images.length.toLocaleString()} loaded image(s) selected.`);
  }, [images, announce]);

  const handleSelectAllMatching = useCallback(() => {
    setSelectionMode('matching');
    setSelectedImages(new Set());
    setExcludedImageIds(new Set());
    setSelectionAnchorId(null);
    announce(
      `Every image matching the current filters is selected. The exact set is resolved when an action runs, about ${total.toLocaleString()} right now.`
    );
  }, [total, announce]);

  const handleClearSelection = useCallback(() => {
    clearSelection();
    announce('Selection cleared.');
  }, [clearSelection, announce]);

  const handleToggleImage = useCallback(
    (imageId: string) => {
      const withShift = shiftHeldRef.current;

      // In "all matching" scope a tile click is a de-selection: it adds an exclusion the server
      // subtracts when it resolves the scope.
      if (selectionMode === 'matching') {
        setExcludedImageIds((prev) => {
          const next = new Set(prev);
          if (next.has(imageId)) next.delete(imageId);
          else next.add(imageId);
          return next;
        });
        setSelectionAnchorId(imageId);
        return;
      }

      if (withShift && selectionAnchorId && selectionAnchorId !== imageId) {
        const anchorIndex = images.findIndex((img) => img.id === selectionAnchorId);
        const targetIndex = images.findIndex((img) => img.id === imageId);
        if (anchorIndex !== -1 && targetIndex !== -1) {
          const [from, to] = anchorIndex < targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex];
          const rangeIds = images.slice(from, to + 1).map((img) => img.id);
          setSelectedImages((prev) => {
            const next = new Set(prev);
            rangeIds.forEach((id) => next.add(id));
            return next;
          });
          setSelectionAnchorId(imageId);
          announce(`${rangeIds.length.toLocaleString()} image(s) added to the selection.`);
          return;
        }
      }

      setSelectedImages((prev) => {
        const next = new Set(prev);
        if (next.has(imageId)) {
          next.delete(imageId);
        } else {
          next.add(imageId);
        }
        return next;
      });
      setSelectionAnchorId(imageId);
    },
    [images, selectionAnchorId, selectionMode, announce]
  );

  /** What the grid paints as selected. In "all matching" scope every loaded tile is selected except the exclusions. */
  const gridSelectedImages = useMemo(() => {
    if (selectionMode !== 'matching') return selectedImages;
    const next = new Set<string>();
    images.forEach((img) => {
      if (!excludedImageIds.has(img.id)) next.add(img.id);
    });
    return next;
  }, [selectionMode, selectedImages, images, excludedImageIds]);

  /** How many images an action would affect. In scope mode it is the server's matching total minus the exclusions — an estimate until the action resolves. */
  const selectedCount =
    selectionMode === 'matching'
      ? Math.max(0, total - excludedImageIds.size)
      : selectedImages.size;

  const hasSelection = selectionMode === 'matching' || selectedImages.size > 0;

  /** The scope to send with a bulk action, or null when the action takes explicit ids. */
  const selectionScope: ImageSelectionScope | null =
    selectionMode === 'matching'
      ? { filters, excluded_image_ids: Array.from(excludedImageIds) }
      : null;

  return {
    selectionMode,
    selectedImages,
    excludedImageIds,
    gridSelectedImages,
    selectedCount,
    hasSelection,
    selectionScope,
    clearSelection,
    handleSelectLoaded,
    handleSelectAllMatching,
    handleClearSelection,
    handleToggleImage,
  };
}

export type ImageSelection = ReturnType<typeof useImageSelection>;

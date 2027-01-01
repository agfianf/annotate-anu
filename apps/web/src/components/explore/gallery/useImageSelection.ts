/** Which images, or objects, the next action applies to: some loaded ones, or everything that matches the filters. */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ImageSelectionScope } from '@/lib/data-management-client';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import { createSelectionStore, NOTHING_SELECTED } from '@/lib/image-selection';
import { useChoosing } from './useChoosing';

interface ImageSelectionOptions {
  images: readonly { id: string }[];
  total: number;
  filters: ImageFilterContract;
  committedFilterKey: string;
  /** Says a change aloud for screen readers. */
  announce: (message: string) => void;
  /** What one of them is called. */
  noun?: 'image' | 'object';
}

export function useImageSelection({ images, total, filters, committedFilterKey, announce, noun = 'image' }: ImageSelectionOptions) {
  const [store] = useState(createSelectionStore);
  // Only what a finished click or drag left behind: this hook draws the whole page.
  const { mode, selected, excluded } = useSyncExternalStore(store.subscribe, store.settled);
  const choosing = useChoosing(store, images, () => {
    const now = store.live();
    announce(now.mode === 'matching' ? `${plural(now.excluded.size, noun)} left out of the selection.` : `${plural(now.selected.size, noun)} selected.`);
  });

  const clearSelection = useCallback(() => store.set(NOTHING_SELECTED), [store]);

  // After a change of the filters, the ids no longer say what is on screen, and "all that match" would mean other images.
  const previousFilterKeyRef = useRef(committedFilterKey);
  useEffect(() => {
    if (previousFilterKeyRef.current === committedFilterKey) return;
    previousFilterKeyRef.current = committedFilterKey;
    const now = store.live();
    if (now.mode === 'loaded' && now.selected.size === 0) return;
    clearSelection();
    announce(`Filters changed, so the ${noun} selection was cleared.`);
  }, [committedFilterKey, store, clearSelection, announce, noun]);

  const handleSelectLoaded = useCallback(() => {
    store.set({ ...NOTHING_SELECTED, selected: new Set(images.map(({ id }) => id)) });
    announce(`${plural(images.length, `loaded ${noun}`)} selected.`);
  }, [store, images, announce, noun]);

  const handleSelectAllMatching = useCallback(() => {
    store.set({ ...NOTHING_SELECTED, mode: 'matching' });
    announce(`Every image that matches the filters is selected, about ${total.toLocaleString()} right now. Which ones is looked up when an action runs.`);
  }, [store, total, announce]);

  const handleClearSelection = useCallback(() => {
    clearSelection();
    announce('Selection cleared.');
  }, [clearSelection, announce]);

  const isMatching = mode === 'matching';
  /** What to send with an action, or null when it takes ids. */
  const selectionScope: ImageSelectionScope | null = isMatching ? { filters, excluded_image_ids: [...excluded] } : null;

  return {
    store,
    choosing,
    total,
    selectionMode: mode,
    selectedImages: selected,
    excludedImageIds: excluded,
    /** How many images an action would change. With everything selected, an estimate until it runs. */
    selectedCount: isMatching ? Math.max(0, total - excluded.size) : selected.size,
    hasSelection: isMatching || selected.size > 0,
    selectionScope,
    clearSelection,
    handleSelectLoaded,
    handleSelectAllMatching,
    handleClearSelection,
  };
}

export type ImageSelection = ReturnType<typeof useImageSelection>;

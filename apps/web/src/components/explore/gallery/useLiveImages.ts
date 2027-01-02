/** Changes of images in Explore: they show at once, and what depends on them is read again when the server has them. */

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { refreshBoards } from '@/lib/board-queries';
import type { SharedImage } from '@/lib/data-management-client';
import { COUNTS_QUERY_KEY, EXPLORE_QUERY_KEY, OBJECTS_QUERY_KEY, outdateImages, outdateObjects, shownLists, type ChangedField } from '@/lib/explore-cache';
import type { SelectionStore } from '@/lib/image-selection';
import { findImages, whichLeft, writeImages, type ImageChanges } from '@/lib/live-images';

/** Somebody who goes from image to image with the keys does not make the charts and the counts load after each of them. */
const RESTS_MS = 400;

interface LiveImagesOptions {
  projectId: string;
  /** What is selected. An image that left the list cannot stay in it, because nobody sees it any more. */
  selection: SelectionStore;
  refetch: () => Promise<unknown>;
  fetchNextPage: () => void;
  /** The changed images, also those that left the list. */
  onChanged: (images: ReadonlyMap<string, SharedImage>) => void;
}

export function useLiveImages({ projectId, selection, refetch, fetchNextPage, onChanged }: LiveImagesOptions) {
  const queryClient = useQueryClient();
  const current = useRef({ refetch, fetchNextPage, onChanged });
  useEffect(() => {
    current.current = { refetch, fetchNextPage, onChanged };
  });

  const state = useRef({
    /** Requests with changes that are on their way. The places of a page that is asked for meanwhile would count without them. */
    sending: 0,
    /** What to read once they have arrived. */
    wants: 'nothing' as 'nothing' | 'page' | 'all',
    fields: new Set<ChangedField>(),
    /** The lists that were on the screen with every change since. */
    kept: null as Set<string> | null,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    isShown: false,
  });
  useEffect(() => {
    const now = state.current;
    now.isShown = true;
    return () => {
      now.isShown = false;
    };
  }, []);

  const settle = useCallback(() => {
    const now = state.current;
    void queryClient.invalidateQueries({ queryKey: [COUNTS_QUERY_KEY, projectId] });
    const kept = now.kept ?? shownLists(queryClient, projectId);
    now.kept = null;
    for (const field of now.fields) {
      void outdateImages(queryClient, projectId, field, kept);
      outdateObjects(queryClient, projectId, field);
    }
    // The charts show how many images have each tag, and a verdict only through their filters
    if (now.fields.has('tag_ids')) {
      refreshBoards(queryClient, projectId);
      void queryClient.invalidateQueries({ queryKey: ['tags', projectId] });
    } else if (now.fields.has('review')) refreshBoards(queryClient, projectId, 'review');
    now.fields.clear();

    const { mode, selected } = selection.settled();
    if (mode === 'loaded' && selected.size > 0) selection.leave(whichLeft(queryClient, projectId, selected));

    const wantsAll = now.wants === 'all';
    now.wants = 'nothing';
    if (!wantsAll || !now.isShown) return;
    void current.current.refetch();
    void queryClient.invalidateQueries({ queryKey: [OBJECTS_QUERY_KEY, projectId], predicate: ({ state: { isInvalidated } }) => isInvalidated });
  }, [queryClient, projectId, selection]);

  /** Shows changes of images at once. What does not match the filters any more leaves the list. */
  const write = useCallback(
    (changes: ImageChanges) => {
      // The answer on its way may be from before this change or from after it. Nobody can tell, so its places are not to be trusted
      const isReading = queryClient.isFetching({ queryKey: [EXPLORE_QUERY_KEY, projectId], type: 'active' }) > 0;
      const lists = shownLists(queryClient, projectId);
      state.current.kept = new Set([...(state.current.kept ?? lists)].filter((list) => lists.has(list)));
      const { after, isUnsure } = writeImages(queryClient, projectId, changes);
      if (isUnsure || (isReading && after.size > 0)) state.current.wants = 'all';
      if (after.size > 0) current.current.onChanged(after);
      const now = state.current;
      if (now.sending > 0 || (now.wants !== 'all' && after.size === 0)) return;
      clearTimeout(now.timer);
      now.timer = setTimeout(settle, RESTS_MS);
    },
    [queryClient, projectId, settle]
  );

  const begin = useCallback((field: ChangedField) => {
    clearTimeout(state.current.timer);
    state.current.fields.add(field);
    state.current.sending++;
  }, []);

  const end = useCallback(() => {
    const now = state.current;
    now.sending--;
    if (now.sending > 0) return;
    if (now.wants === 'page') {
      now.wants = 'nothing';
      // While the loaded pages are read again, the gallery asks by itself as soon as that is done
      if (now.isShown && !queryClient.isFetching({ queryKey: [EXPLORE_QUERY_KEY, projectId], type: 'active' })) current.current.fetchNextPage();
    }
    now.timer = setTimeout(settle, RESTS_MS);
  }, [queryClient, projectId, settle]);

  /** The next page, as soon as the server has every change. */
  const fetchMore = useCallback(() => {
    const now = state.current;
    if (now.wants === 'all') return;
    if (now.sending > 0) now.wants = 'page';
    else current.current.fetchNextPage();
  }, []);

  const find = useCallback((ids: Iterable<string>) => findImages(queryClient, projectId, ids), [queryClient, projectId]);

  return useMemo(() => ({ write, begin, end, fetchMore, find }), [write, begin, end, fetchMore, find]);
}

export type LiveImages = ReturnType<typeof useLiveImages>;

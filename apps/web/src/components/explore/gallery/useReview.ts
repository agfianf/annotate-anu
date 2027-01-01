/** The review of a project's images: who is good, who needs a fix, what was looked at, and the way back. */

import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '@/lib/api-error';
import { projectImagesApi, type ExploreResponse, type ImageSelectionScope, type ReviewVerdict, type SharedImage, type SidebarAggregationResponse } from '@/lib/data-management-client';
import { canTakeTags, EXPLORE_QUERY_KEY } from '@/lib/explore-cache';
import { plural } from '@/lib/format';
import { createSelectionStore, NOTHING_SELECTED } from '@/lib/image-selection';
import { REVIEW_WORDS, sweptVerdicts, withCounts, withVerdicts, type Verdicts } from '@/lib/review';
import { createVerdictQueue } from '@/lib/verdict-queue';
import { useChoosing } from './useChoosing';

const COUNTS_KEY = 'sidebar-aggregations';
/** A page that was asked for before a verdict brings the old one. For this long, ours is the newer one. */
const NEWS_MS = 15_000;
const MOST_UNDO = 50;

/** The images that were on screen for a moment. Outside of React, because it grows while the gallery scrolls. */
function createSeen() {
  const ids = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  const tell = () => {
    version++;
    listeners.forEach((listener) => listener());
  };
  return {
    has: (id: string) => ids.has(id),
    version: () => version,
    add: (images: readonly SharedImage[]) => {
      const before = ids.size;
      for (const { id } of images) ids.add(id);
      if (ids.size > before) tell();
    },
    clear: () => {
      ids.clear();
      tell();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type Seen = ReturnType<typeof createSeen>;

interface ReviewOptions {
  projectId: string;
  images: SharedImage[];
  isReviewing: boolean;
  committedFilterKey: string;
  /** The filters ask for a verdict, so an image can stop matching when it gets another one. */
  isFilteredByVerdict: boolean;
  refetch: () => Promise<unknown>;
  fetchNextPage: () => void;
}

export function useReview({ projectId, images, isReviewing, committedFilterKey, isFilteredByVerdict, refetch, fetchNextPage }: ReviewOptions) {
  const queryClient = useQueryClient();
  const [seen] = useState(createSeen);
  const [marks] = useState(createSelectionStore);
  const [undoable, setUndoable] = useState<Verdicts[]>([]);
  /** Grows when the gallery should go back to its first row. */
  const [topKey, setTopKey] = useState(0);

  const current = useRef({ images, isFilteredByVerdict, refetch });
  useEffect(() => {
    current.current = { images, isFilteredByVerdict, refetch };
  });
  const news = useRef(new Map<string, { verdict: ReviewVerdict | null; before: ReviewVerdict | null; at: number }>());
  /** Some loaded images may not match the filters any more. The places of the next page count without them. */
  const isOutdated = useRef(false);
  const startsOver = useRef(false);

  const write = useCallback(
    (verdicts: Verdicts) => {
      const isActiveCount = { queryKey: [COUNTS_KEY, projectId], type: 'active' as const };
      queryClient.setQueriesData<SidebarAggregationResponse>(isActiveCount, (counts) => counts?.review && { ...counts, review: withCounts(counts.review, current.current.images, verdicts) });
      queryClient.setQueriesData<InfiniteData<ExploreResponse>>({ queryKey: [EXPLORE_QUERY_KEY, projectId], predicate: canTakeTags }, (data) => withVerdicts(data, verdicts));
    },
    [queryClient, projectId]
  );

  /** What was counted or found by verdict is counted and found again when it is next looked at. The list on screen stays, so that nothing moves below the pointer. */
  const settleQueries = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: [COUNTS_KEY, projectId] });
    void queryClient.invalidateQueries({
      queryKey: [EXPLORE_QUERY_KEY, projectId],
      predicate: (query) => String(query.queryKey[2]).includes('review') && !query.isActive(),
      refetchType: 'none',
    });
  }, [queryClient, projectId]);

  const queue = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- the queue calls these once an answer is there, never while rendering
      createVerdictQueue({
        send: (verdict, ids) => projectImagesApi.review(projectId, verdict, ids),
        onFailed: (ids, error) => {
          if (ids.length === 0) return;
          const before = new Map(ids.map((id) => [id, news.current.get(id)?.before ?? null]));
          ids.forEach((id) => news.current.delete(id));
          write(before);
          toast.error(getApiErrorMessage(error, `The verdict on ${plural(ids.length, 'image')} could not be saved`));
        },
        onIdle: () => {
          settleQueries();
          if (!startsOver.current) return;
          startsOver.current = false;
          isOutdated.current = false;
          void current.current.refetch().then(() => setTopKey((key) => key + 1));
        },
      }),
    [projectId, write, settleQueries]
  );

  const change = useCallback(
    (verdicts: Verdicts, known: readonly SharedImage[]) => {
      const before = new Map(known.filter(({ id }) => verdicts.has(id)).map(({ id, review_state }) => [id, review_state ?? null]));
      const changed = new Map([...verdicts].filter(([id, verdict]) => before.get(id) !== verdict));
      if (changed.size === 0) return null;
      const at = Date.now();
      for (const [id, verdict] of changed) news.current.set(id, { verdict, before: before.get(id) ?? null, at });
      if (current.current.isFilteredByVerdict) isOutdated.current = true;
      write(changed);
      queue(changed);
      return new Map([...changed.keys()].map((id) => [id, before.get(id) ?? null]));
    },
    [write, queue]
  );

  /** Gives these images a verdict. All of them come back with one undo. */
  const give = useCallback(
    (verdicts: Verdicts, known: readonly SharedImage[] = current.current.images) => {
      const before = change(verdicts, known);
      if (before) setUndoable((steps) => [...steps.slice(1 - MOST_UNDO), before]);
    },
    [change]
  );

  const giveOne = useCallback(
    (image: SharedImage, verdict: ReviewVerdict | null) => give(new Map([[image.id, verdict]]), [image]),
    [give]
  );

  const undo = useCallback(() => {
    const last = undoable.at(-1);
    if (!last) return;
    setUndoable(undoable.slice(0, -1));
    change(last, current.current.images);
  }, [undoable, change]);

  /** The images that were looked at and have no verdict. */
  const unmarked = useCallback(() => images.filter(({ id, review_state }) => !review_state && seen.has(id)), [images, seen]);
  const approveRest = () => {
    const rest = unmarked();
    if (rest.length === 0) return;
    // With a filter for what is not reviewed, this empties the list: the next ones take their place
    startsOver.current = isFilteredByVerdict;
    give(new Map(rest.map(({ id }) => [id, 'good'])), rest);
    toast.success(`${plural(rest.length, 'image')} approved`);
  };

  /** Everything that matches the filters, which only the server knows. */
  const giveAll = async (scope: ImageSelectionScope, verdict: ReviewVerdict) => {
    try {
      const { images_affected } = await projectImagesApi.review(projectId, verdict, scope);
      toast.success(`${plural(images_affected, 'image')} marked as ${REVIEW_WORDS[verdict].toLowerCase()}`);
      setUndoable([]);
      await queryClient.invalidateQueries({ queryKey: [EXPLORE_QUERY_KEY, projectId] });
      settleQueries();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The verdict could not be saved'));
    }
  };

  // A page that was on its way while a verdict was given still has the old one
  useEffect(() => {
    const now = Date.now();
    const missed = new Map<string, ReviewVerdict | null>();
    for (const [id, { at }] of news.current) if (now - at > NEWS_MS) news.current.delete(id);
    if (news.current.size === 0) return;
    for (const { id, review_state } of images) {
      const mine = news.current.get(id);
      if (mine && mine.verdict !== (review_state ?? null)) missed.set(id, mine.verdict);
    }
    if (missed.size > 0) queryClient.setQueriesData<InfiniteData<ExploreResponse>>({ queryKey: [EXPLORE_QUERY_KEY, projectId], predicate: canTakeTags }, (data) => withVerdicts(data, missed));
  }, [images, queryClient, projectId]);

  // The marks of the sweep are the images that need a fix. During a drag, the drag has the word.
  useEffect(() => {
    if (!isReviewing || marks.live() !== marks.settled()) return;
    marks.set({ ...NOTHING_SELECTED, selected: new Set(images.filter(({ review_state }) => review_state === 'needs_fix').map(({ id }) => id)) });
  }, [isReviewing, images, marks]);
  const sweeping = useChoosing(marks, images, () => give(sweptVerdicts(current.current.images, marks.live().selected)));

  useEffect(() => seen.clear(), [seen, committedFilterKey, isReviewing]);

  /** The next page, or all of them again when some loaded images do not match any more: the server counts the places without them, so the next page would leave as many out. */
  const fetchMore = useCallback(() => {
    if (!isOutdated.current) return fetchNextPage();
    isOutdated.current = false;
    void refetch();
  }, [fetchNextPage, refetch]);

  return { seen, marks, sweeping, give, giveOne, giveAll, undo, canUndo: undoable.length > 0, unmarked, approveRest, fetchMore, topKey };
}

export type Review = ReturnType<typeof useReview>;

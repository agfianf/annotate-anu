/** The review of a project's images: who is good, who needs a fix, what was looked at, and the way back. */

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '@/lib/api-error';
import { projectImagesApi, type ImageSelectionScope, type ReviewVerdict, type SharedImage } from '@/lib/data-management-client';
import { EXPLORE_QUERY_KEY } from '@/lib/explore-cache';
import { plural } from '@/lib/format';
import { createSelectionStore, NOTHING_SELECTED } from '@/lib/image-selection';
import { dropNews, holdNews, settleNews, type ImageChanges } from '@/lib/live-images';
import { REVIEW_WORDS, sweptVerdicts, type Verdicts } from '@/lib/review';
import { createVerdictQueue } from '@/lib/verdict-queue';
import { useChoosing } from './useChoosing';
import type { LiveImages } from './useLiveImages';

const MOST_UNDO = 50;

const asChanges = (verdicts: Verdicts): ImageChanges => new Map([...verdicts].map(([id, review_state]) => [id, { review_state }]));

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
  live: LiveImages;
}

export function useReview({ projectId, images, isReviewing, committedFilterKey, isFilteredByVerdict, live }: ReviewOptions) {
  const queryClient = useQueryClient();
  const [seen] = useState(createSeen);
  const [marks] = useState(createSelectionStore);
  /** What each step gave, and what the images had before it. */
  const [undoable, setUndoable] = useState<{ before: Verdicts; given: Verdicts }[]>([]);
  /** Grows when the gallery should go back to its first row. */
  const [topKey, setTopKey] = useState(0);

  const write = useCallback((verdicts: Verdicts) => live.write(asChanges(verdicts)), [live]);

  const queue = useMemo(
    () =>
      createVerdictQueue({
        send: (verdict, ids) => projectImagesApi.review(projectId, verdict, ids),
        onFailed: (stored, error) => {
          if (stored.size === 0) return;
          dropNews(projectId, 'review_state', stored.keys());
          // Those that left the list with their verdict come back to their places
          write(stored);
          toast.error(getApiErrorMessage(error, `The verdict on ${plural(stored.size, 'image')} could not be saved`));
        },
        onIdle: () => {
          settleNews(projectId, 'review_state');
          live.end();
        },
      }),
    [projectId, write, live]
  );

  /** `known` is what the images had as far as the caller can tell, for those that no list on the screen has. */
  const change = useCallback(
    (verdicts: Verdicts, known: Verdicts) => {
      const before = new Map([...known, ...[...live.find(verdicts.keys())].map(([id, { review_state }]) => [id, review_state ?? null] as const)]);
      const changed = new Map([...verdicts].filter(([id, verdict]) => before.get(id) !== verdict));
      if (changed.size === 0) return null;
      if (!queue.isSending()) live.begin('review');
      holdNews(projectId, 'review_state', asChanges(changed));
      write(changed);
      queue.add(changed, before);
      return new Map([...changed.keys()].map((id) => [id, before.get(id) ?? null]));
    },
    [projectId, write, queue, live]
  );

  /** Gives these images a verdict. All of them come back with one undo. */
  const give = useCallback(
    (verdicts: Verdicts, known: Verdicts = new Map()) => {
      const before = change(verdicts, known);
      if (before) setUndoable((steps) => [...steps.slice(1 - MOST_UNDO), { before, given: verdicts }]);
    },
    [change]
  );

  /** The large view of the objects still shows an image while the next one loads, and no list has it then. */
  const giveOne = useCallback(
    ({ id, review_state }: SharedImage, verdict: ReviewVerdict | null) => give(new Map([[id, verdict]]), new Map([[id, review_state ?? null]])),
    [give]
  );

  const undo = useCallback(() => {
    const last = undoable.at(-1);
    if (!last) return;
    setUndoable(undoable.slice(0, -1));
    change(last.before, last.given);
  }, [undoable, change]);

  /** The images that were looked at and have no verdict. */
  const unmarked = useCallback(() => images.filter(({ id, review_state }) => !review_state && seen.has(id)), [images, seen]);
  const approveRest = () => {
    const rest = unmarked();
    if (rest.length === 0) return;
    give(new Map(rest.map(({ id }) => [id, 'good'])));
    // With a filter for what is not reviewed, the next ones take their place, and what was scrolled past is gone
    if (isFilteredByVerdict) setTopKey((key) => key + 1);
    toast.success(`${plural(rest.length, 'image')} approved`);
  };

  /** Everything that matches the filters, which only the server knows. Says whether it was saved. */
  const giveAll = async (scope: ImageSelectionScope, verdict: ReviewVerdict): Promise<boolean> => {
    const start = Date.now();
    live.begin('review');
    try {
      const { images_affected } = await projectImagesApi.review(projectId, verdict, scope);
      toast.success(`${plural(images_affected, 'image')} marked as ${REVIEW_WORDS[verdict].toLowerCase()}`);
      setUndoable([]);
      // What the server says now is newer than the single verdicts before it
      dropNews(projectId, 'review_state', { upTo: start });
      // The loaded ones show it before all of them are read again
      const excluded = new Set(scope.excluded_image_ids);
      write(new Map(images.filter(({ id }) => !excluded.has(id)).map(({ id }) => [id, verdict])));
      await queryClient.invalidateQueries({ queryKey: [EXPLORE_QUERY_KEY, projectId] });
      return true;
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The verdict could not be saved'));
      return false;
    } finally {
      live.end();
    }
  };

  // The marks of the sweep are the images that need a fix. During a drag, the drag has the word, and only the marks of images that came meanwhile join in.
  const known = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!isReviewing) return;
    const marked = images.filter(({ review_state }) => review_state === 'needs_fix').map(({ id }) => id);
    if (marks.live() === marks.settled()) marks.set({ ...NOTHING_SELECTED, selected: new Set(marked) });
    else {
      const late = marked.filter((id) => !known.current.has(id));
      if (late.length > 0) marks.join(late);
    }
    known.current = new Set(images.map(({ id }) => id));
  }, [isReviewing, images, marks]);
  const sweeping = useChoosing(marks, images, (before, now) => give(sweptVerdicts(before.selected, now.selected)));

  useEffect(() => seen.clear(), [seen, committedFilterKey, isReviewing]);

  return { seen, marks, sweeping, give, giveOne, giveAll, undo, canUndo: undoable.length > 0, unmarked, approveRest, topKey };
}

export type Review = ReturnType<typeof useReview>;

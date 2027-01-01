/** The single objects of Explore: what is loaded, which one is open, and how they are shown. */

import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import type { SharedImage } from '@/lib/data-management-client';
import { canBeOutdated } from '@/lib/explore-cache';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { exploreObjectsQuery } from '@/lib/explore-queries';
import type { ExploreObject } from '@/lib/object-crops';

const GROUND_KEY = 'explore-objects-ground';
const savedGround = () => localStorage.getItem(GROUND_KEY) !== 'original';

/** The one that was open last, to come back to after correcting it on the annotation page. */
let lastOpen: { list: string; id: string } | null = null;

const nothing: ExploreObject[] = [];

export function useObjects({ projectId, filters, isOn }: { projectId: string; filters: ImageFilterContract; isOn: boolean }) {
  const options = exploreObjectsQuery(projectId, filters);
  const list = options.queryKey.join();
  const query = useInfiniteQuery({ ...options, enabled: isOn, placeholderData: keepPreviousData });
  const pages = query.data?.pages;
  const objects = useMemo(() => pages?.flatMap((page) => page.objects) ?? nothing, [pages]);

  const [isBlack, setIsBlack] = useState(savedGround);
  const showBlack = (next: boolean) => {
    setIsBlack(next);
    localStorage.setItem(GROUND_KEY, next ? 'black' : 'original');
  };

  const [open, setOpen] = useState<ExploreObject | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (open) lastOpen = { list, id: open.id };
  }, [open, list]);
  // The list may have been read again since, with the object in another place
  const openIndex = useMemo(() => (open ? objects.findIndex(({ id }) => id === open.id) : -1), [open, objects]);

  // An object that got a verdict or a tag can leave a filtered list while it is open. What was before it still says where to go on.
  const [lastPlace, setLastPlace] = useState({ objects: nothing, index: 0 });
  if (openIndex >= 0 && (lastPlace.index !== openIndex || lastPlace.objects !== objects)) setLastPlace({ objects, index: openIndex });
  const gap = useMemo(() => {
    if (openIndex >= 0) return openIndex;
    const before = new Set(lastPlace.objects.slice(0, lastPlace.index).map(({ id }) => id));
    return objects.filter(({ id }) => before.has(id)).length;
  }, [openIndex, lastPlace, objects]);
  const [previous, next] = [gap - 1, openIndex >= 0 ? openIndex + 1 : gap];

  const { hasNextPage, isFetching, fetchNextPage, refetch } = query;
  // The loaded objects are still there, but nothing asks for more before the user does
  const moreError = pages ? query.error : null;
  const queryClient = useQueryClient();
  const key = options.queryKey;
  /** The next page, or all of them again when some loaded objects may not match any more. Only after a verdict or a tag can that be, so in other lists the mark comes from a page that failed, and that page alone is asked for again. */
  const fetchMore = useCallback(() => {
    if (canBeOutdated(key) && queryClient.getQueryState(key)?.isInvalidated) void refetch();
    else void fetchNextPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `list` is the key as text
  }, [queryClient, list, refetch, fetchNextPage]);

  const isOpen = !!open;
  useEffect(() => {
    if (isOpen && next >= objects.length - 4 && hasNextPage && !isFetching && !moreError) fetchMore();
  }, [isOpen, next, objects.length, hasNextPage, isFetching, moreError, fetchMore]);

  /** Next was pressed at the last loaded object, and the one after it is on its way. */
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [failures, setFailures] = useState(0);
  if (isAdvancing) {
    const isOver = !isFetching && (!!moreError || !hasNextPage);
    if (!open || objects[next] || isOver) setIsAdvancing(false);
    if (open && objects[next]) setOpen(objects[next]);
    else if (open && isOver && moreError) setFailures(failures + 1);
  }
  useEffect(() => {
    if (failures > 0) toast.error('The next objects could not be loaded');
  }, [failures]);

  const step = (by: 1 | -1) => {
    const object = objects[by > 0 ? next : previous];
    if (object) {
      setIsAdvancing(false);
      setOpen(object);
    } else if (by > 0 && hasNextPage) {
      setIsAdvancing(true);
      // While the loaded pages are read again, the effect above asks as soon as that is done
      if (!isFetching) fetchMore();
    }
  };

  return {
    objects,
    total: pages?.[0]?.total ?? 0,
    imageTotal: pages?.[0]?.image_total ?? 0,
    isLoading: query.isLoading,
    isFetching,
    isPending: query.isPlaceholderData,
    error: query.error,
    refetch,
    hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    nextPageError: moreError,
    fetchNextPage: fetchMore,
    isBlack,
    showBlack,
    open: openIndex >= 0 ? objects[openIndex] : open,
    openIndex,
    /** Where the open one is, or would be if it still matched the filters. */
    openPlace: open ? gap : null,
    opener,
    openObject: (object: ExploreObject) => {
      const { activeElement } = document;
      setOpener(activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null);
      setOpen(object);
    },
    step,
    hasPrevious: previous >= 0,
    hasNext: next < objects.length || hasNextPage,
    isAdvancing,
    close: useCallback(() => setOpen(null), [setOpen]),
    /** Another one starts at the first row again. */
    list,
    /** Where it starts instead. */
    startAt: lastOpen?.list === list ? lastOpen.id : null,
  };
}

export type Objects = ReturnType<typeof useObjects>;

/**
 * The open object with the image it is on. While the image of the next one is on its way, the one before stays, so that the large view does not close and open again.
 */
export function useOpenObject({ open }: Objects, images: readonly SharedImage[]) {
  const image = open ? images.find(({ id }) => id === open.image_id) : undefined;
  const [shown, setShown] = useState<{ object: ExploreObject; image: SharedImage } | null>(null);
  if (open && image && (shown?.object !== open || shown.image !== image)) setShown({ object: open, image });
  else if (!open && shown) setShown(null);
  return { shown: open ? shown : null, isWaiting: !!open && !image };
}

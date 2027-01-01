/** The single objects of Explore: what is loaded, which one is open, and how they are shown. */

import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import type { SharedImage } from '@/lib/data-management-client';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { exploreObjectsQuery } from '@/lib/explore-queries';
import type { ExploreObject } from '@/lib/object-crops';

const GROUND_KEY = 'explore-objects-ground';
const savedGround = () => localStorage.getItem(GROUND_KEY) !== 'original';

/** The one that was open last, to come back to after correcting it on the annotation page. */
let lastOpen: { list: string; id: string } | null = null;

export function useObjects({ projectId, filters, isOn }: { projectId: string; filters: ImageFilterContract; isOn: boolean }) {
  const options = exploreObjectsQuery(projectId, filters);
  const list = options.queryKey.join();
  const query = useInfiniteQuery({ ...options, enabled: isOn, placeholderData: keepPreviousData });
  const pages = query.data?.pages;
  const objects = useMemo(() => pages?.flatMap((page) => page.objects) ?? [], [pages]);

  const [isBlack, setIsBlack] = useState(savedGround);
  const showBlack = (next: boolean) => {
    setIsBlack(next);
    localStorage.setItem(GROUND_KEY, next ? 'black' : 'original');
  };

  const [open, setOpen] = useState<ExploreObject | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const show = (object: ExploreObject) => {
    lastOpen = { list, id: object.id };
    setOpen(object);
  };
  // The list may have been read again since, with the object in another place
  const openIndex = useMemo(() => (open ? objects.findIndex(({ id }) => id === open.id) : -1), [open, objects]);

  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;
  useEffect(() => {
    if (openIndex >= objects.length - 5 && openIndex >= 0 && hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [openIndex, objects.length, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);

  return {
    objects,
    total: pages?.[0]?.total ?? 0,
    imageTotal: pages?.[0]?.image_total ?? 0,
    isLoading: query.isLoading,
    isFetching,
    isPending: query.isPlaceholderData,
    error: query.error,
    refetch: query.refetch,
    hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    nextPageError: isFetchNextPageError ? query.error : null,
    fetchNextPage,
    isBlack,
    showBlack,
    open: openIndex >= 0 ? objects[openIndex] : open,
    openIndex,
    opener,
    openObject: (object: ExploreObject) => {
      const { activeElement } = document;
      setOpener(activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null);
      show(object);
    },
    step: (by: number) => openIndex >= 0 && objects[openIndex + by] && show(objects[openIndex + by]),
    close: () => setOpen(null),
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

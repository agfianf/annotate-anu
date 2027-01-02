/** The images of the gallery in rows that fill the width. Only the rows on screen are in the page, so that 10,000 images scroll like ten. */

import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { AlertCircle, RefreshCw } from '@/components/ui/icons';
import { prefetchImages } from '@/hooks/useAuthenticatedImage';
import { useJustifiedRows } from '@/hooks/useJustifiedRows';
import { useTileDrag } from '@/hooks/useTileDrag';
import type { SharedImage } from '@/lib/data-management-client';
import { aspectRatioOf } from '@/lib/justified-layout';
import { imageAt, placesOf } from '@/lib/justified-place';
import { rowThumbnailUrls } from '@/lib/thumbnail-tier';
import type { Choosing } from './gallery/useChoosing';
import { ImageTile, type TileLook } from './ImageTile';
import { GRID_SPACING, rememberGridWidth } from './toolbar/gridSize';

interface VirtualizedImageGridProps extends Omit<TileLook, 'store'> {
  images: SharedImage[];
  /** What a click, a drag and a range do to the images. */
  choosing: Choosing;
  targetRowHeight: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /** Any reading of the gallery, the loaded pages included. */
  isFetching: boolean;
  fetchNextPage: () => void;
  /** The last next page could not be loaded. It is only asked for again when the user does. */
  nextPageError?: Error | null;
  /** Called with the rows that were on screen long enough to be looked at. */
  onSeen?: (images: readonly SharedImage[]) => void;
  /** The image that is open in the large view, or the one that took its place. Its row stays in the page, so that one comes back to it. */
  openImageId?: string | null;
}

/** Keys that move from tile to tile. */
const NAVIGATION_KEYS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']);

/** Rows skipped by PageUp and PageDown. */
const PAGE_ROW_STEP = 5;

/** A row that is on screen for less time than this only flew by. */
const LOOKED_AT_MS = 250;

type TileControl = 'open' | 'select' | 'remove-tag' | 'retry';

interface RowProps extends TileLook {
  top: number;
  height: number;
  /** The place of the first image in the whole list. */
  first: number;
  images: readonly SharedImage[];
  activeImageId: string | null;
}

const Row = memo(function Row({ top, height, first, images, activeImageId, ...look }: RowProps) {
  return (
    <div className="absolute left-0 top-0 flex" style={{ height, gap: GRID_SPACING, transform: `translateY(${top}px)` }}>
      {images.map((image, column) => (
        <ImageTile key={image.id} image={image} index={first + column} width={height * aspectRatioOf(image)} height={height} isActive={image.id === activeImageId} {...look} />
      ))}
    </div>
  );
});

export function VirtualizedImageGrid({
  images, choosing, targetRowHeight, hasNextPage, isFetchingNextPage, isFetching, fetchNextPage, nextPageError = null, onSeen, openImageId = null, ...look
}: VirtualizedImageGridProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    if (!parentRef.current) return;
    const resizeObserver = new ResizeObserver(([entry]) => {
      // `contentRect` is the inside of the padding already.
      setContainerWidth(entry.contentRect.width);
      rememberGridWidth(entry.contentRect.width);
    });
    resizeObserver.observe(parentRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  const { layout, rowImageLists } = useJustifiedRows({ images, containerWidth, targetRowHeight, spacing: GRID_SPACING });
  const places = useMemo(() => placesOf(layout.rows, GRID_SPACING), [layout]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's functions cannot be memoized. The React Compiler is not part of this build, and nothing here hands them to a memoized child.
  const rowVirtualizer = useVirtualizer({
    count: layout.rows.length + (hasNextPage ? 1 : 0),
    getScrollElement: () => parentRef.current,
    // The row that waits for the next page is as high as the one that will replace it, so that nothing jumps.
    estimateSize: (index) => (layout.rows[index]?.height ?? Math.max(targetRowHeight, 96)) + GRID_SPACING,
    overscan: 2,
    // Drawing each row at once, in the middle of a scroll event, makes the browser wait.
    useFlushSync: false,
  });

  // Other heights, after a change of the width or the size of the tiles
  useEffect(() => {
    rowVirtualizer.measure();
  }, [layout, rowVirtualizer]);

  const virtualItems = rowVirtualizer.getVirtualItems();
  const lastVisibleIndex = virtualItems.at(-1)?.index ?? -1;

  // Infinite scroll trigger. Asking earlier than two rows before the end was tried: with small tiles, more pictures are then asked for than arrive, and the scroll shows twice as many grey tiles at half the frame rate. A failed next page stops the loop: retry is explicit, so the sentinel cannot spin (or refetch) forever.
  useEffect(() => {
    // No rows means that the width is not known yet, and it stays unknown in a tab in the background. Asking for pages then would load the whole project, one page after the other.
    // Asking while the loaded pages are read again would stop that and leave them as they were.
    if (layout.rows.length > 0 && lastVisibleIndex >= layout.rows.length - 2 && hasNextPage && !isFetching && !nextPageError) fetchNextPage();
  }, [lastVisibleIndex, layout.rows.length, hasNextPage, isFetching, nextPageError, fetchNextPage]);

  // Loads the thumbnails of the next two rows at low priority. Rows that were scrolled past are let go, or their requests would hold up the ones on screen.
  useEffect(() => {
    if (lastVisibleIndex < 0) return;
    const urls = [lastVisibleIndex + 1, lastVisibleIndex + 2]
      .filter((index) => index < rowImageLists.length)
      .flatMap((index) => rowThumbnailUrls(rowImageLists[index], layout.rows[index].height));
    return prefetchImages(urls.slice(0, 48));
  }, [lastVisibleIndex, layout.rows, rowImageLists]);

  // Which rows were looked at: those whose middle stays on screen for a moment.
  const onSeenRef = useRef(onSeen);
  const rowsRef = useRef({ rowImageLists, rows: layout.rows, places });
  useEffect(() => {
    onSeenRef.current = onSeen;
    rowsRef.current = { rowImageLists, rows: layout.rows, places };
  });
  const isTellingSeen = !!onSeen;
  useEffect(() => {
    if (!isTellingSeen) return;
    let since = new Map<number, number>();
    const timer = setInterval(() => {
      const view = parentRef.current;
      if (!view || document.hidden) return;
      const { rowImageLists, rows, places } = rowsRef.current;
      const now = performance.now();
      const next = new Map<number, number>();
      const seen: SharedImage[] = [];
      places.tops.forEach((top, row) => {
        const middle = top + rows[row].height / 2;
        if (middle < view.scrollTop || middle > view.scrollTop + view.clientHeight) return;
        const start = since.get(row) ?? now;
        next.set(row, start);
        if (now - start >= LOOKED_AT_MS) seen.push(...rowImageLists[row]);
      });
      since = next;
      if (seen.length > 0) onSeenRef.current?.(seen);
    }, LOOKED_AT_MS);
    return () => clearInterval(timer);
  }, [isTellingSeen]);

  const { onPointerDown, onClick } = useTileDrag({
    ...choosing,
    view: parentRef,
    indexAt: (x, y) => {
      const view = parentRef.current!.getBoundingClientRect();
      const content = contentRef.current!.getBoundingClientRect();
      // Outside of the gallery, the image at the nearest edge counts
      const inside = Math.min(Math.max(y, view.top), view.bottom - 1);
      return imageAt(x - content.left, inside - content.top, layout.rows, places, GRID_SPACING, (index) => aspectRatioOf(images[index]));
    },
    onOpen: (index) => images[index] && look.onOpen(images[index]),
  });

  const [activeImageId, setActiveImageId] = useState<string | null>(null);
  /** Tile whose control last held focus, so focus can be recovered after the virtualizer unmounts it. */
  const focusedImageIdRef = useRef<string | null>(null);
  /** Its place in the list and which of its controls it was, for when the image leaves the list. */
  const focusedPlaceRef = useRef<{ index: number; control: TileControl }>({ index: 0, control: 'open' });
  const focusRequestRef = useRef<{ imageId: string; control: TileControl } | null>(null);

  /** Row/column of every laid-out image, so arrow keys can move by geometry rather than DOM order. */
  const positionById = useMemo(() => {
    const positions = new Map<string, { row: number; column: number }>();
    layout.rows.forEach((row, rowIndex) => {
      row.images.forEach((imageId, columnIndex) => {
        positions.set(imageId, { row: rowIndex, column: columnIndex });
      });
    });
    return positions;
  }, [layout]);

  const openRow = openImageId === null ? undefined : positionById.get(openImageId)?.row;
  useEffect(() => {
    if (openRow !== undefined) rowVirtualizer.scrollToIndex(openRow, { align: 'auto' });
  }, [openRow, rowVirtualizer]);

  // Exactly one tile owns the tab stop. If the active image disappears (filters changed, page
  // replaced) the first image takes over, so Tab always reaches the gallery.
  const effectiveActiveId =
    activeImageId && positionById.has(activeImageId)
      ? activeImageId
      : layout.rows[0]?.images[0] ?? null;

  const resolveTarget = useCallback(
    (key: string, withModifier: boolean): string | null => {
      if (!effectiveActiveId) return null;
      const current = positionById.get(effectiveActiveId);
      if (!current) return null;

      const rows = layout.rows;
      const rowImages = rows[current.row]?.images ?? [];

      const atRow = (rowIndex: number, columnIndex: number): string | null => {
        const target = rows[rowIndex]?.images;
        if (!target || target.length === 0) return null;
        return target[Math.min(columnIndex, target.length - 1)] ?? null;
      };

      switch (key) {
        case 'ArrowRight':
          if (current.column < rowImages.length - 1) return rowImages[current.column + 1];
          return atRow(current.row + 1, 0);
        case 'ArrowLeft':
          if (current.column > 0) return rowImages[current.column - 1];
          return current.row > 0 ? (rows[current.row - 1].images.at(-1) ?? null) : null;
        case 'ArrowDown':
          return atRow(current.row + 1, current.column);
        case 'ArrowUp':
          return atRow(current.row - 1, current.column);
        case 'PageDown':
          return atRow(Math.min(current.row + PAGE_ROW_STEP, rows.length - 1), current.column);
        case 'PageUp':
          return atRow(Math.max(current.row - PAGE_ROW_STEP, 0), current.column);
        case 'Home':
          return withModifier ? (rows[0]?.images[0] ?? null) : (rowImages[0] ?? null);
        case 'End':
          return withModifier
            ? (rows.at(-1)?.images.at(-1) ?? null)
            : (rowImages.at(-1) ?? null);
        default:
          return null;
      }
    },
    [effectiveActiveId, positionById, layout]
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!NAVIGATION_KEYS.has(event.key)) return;
      if (event.altKey || event.metaKey) return;

      // Let text entry own its own caret keys if a field is ever placed inside a tile.
      const target = event.target as HTMLElement;
      const tag = target.tagName;
      if (tag === 'TEXTAREA' || target.isContentEditable) return;
      if (tag === 'INPUT' && (target as HTMLInputElement).type !== 'checkbox') return;

      const nextId = resolveTarget(event.key, event.ctrlKey);
      if (!nextId || nextId === effectiveActiveId) return;

      event.preventDefault();

      // Keep the same kind of control focused while moving between tiles.
      const control = (target.closest('[data-tile-control]')?.getAttribute('data-tile-control') ??
        'open') as TileControl;
      const focusControl: TileControl = control === 'remove-tag' || control === 'retry' ? 'open' : control;

      setActiveImageId(nextId);
      focusRequestRef.current = { imageId: nextId, control: focusControl };

      // The target row may be virtualized out; scroll it in and let the post-render effect
      // place focus once it mounts.
      const position = positionById.get(nextId);
      if (position) rowVirtualizer.scrollToIndex(position.row, { align: 'auto' });
    },
    [resolveTarget, effectiveActiveId, positionById, rowVirtualizer]
  );

  const handleFocusCapture = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const tile = (event.target as HTMLElement).closest('[data-image-id]');
    const imageId = tile?.getAttribute('data-image-id');
    if (!imageId) return;
    focusedImageIdRef.current = imageId;
    const control = (event.target as HTMLElement).closest('[data-tile-control]')?.getAttribute('data-tile-control');
    focusedPlaceRef.current = { index: Number((tile as HTMLElement).dataset.index), control: control === 'select' ? 'select' : 'open' };
    setActiveImageId((current) => (current === imageId ? current : imageId));
  }, []);

  const handleBlurCapture = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // A disconnected target means the virtualizer unmounted the focused tile; keep the id so
    // the effect below can put focus back into the grid instead of letting it fall to <body>.
    if (!target.isConnected) return;
    if (event.relatedTarget && parentRef.current?.contains(event.relatedTarget as Node)) return;
    focusedImageIdRef.current = null;
  }, []);

  // Focus follows the image id, not a DOM position: it lands on the requested tile as soon as
  // the virtualizer mounts it, and falls back to the scroll container when a focused tile is
  // unmounted mid-scroll, so arrow keys keep working.
  useEffect(() => {
    if (!focusRequestRef.current && !focusedImageIdRef.current) return;
    const container = parentRef.current;
    if (!container) return;

    const request = focusRequestRef.current;
    if (request) {
      const selector = `[data-image-id="${CSS.escape(request.imageId)}"] [data-tile-control="${request.control}"]`;
      const element = container.querySelector<HTMLElement>(selector);
      if (element) {
        focusRequestRef.current = null;
        focusedImageIdRef.current = request.imageId;
        element.focus();
        return;
      }
    }

    const trackedId = focusedImageIdRef.current;
    if (!trackedId) return;
    const place = positionById.get(trackedId);
    if (place) focusedPlaceRef.current.index = places.firsts[place.row] + place.column;
    if (document.activeElement !== document.body) return;
    const stillMounted = container.querySelector(`[data-image-id="${CSS.escape(trackedId)}"]`);
    if (stillMounted) return;
    // It stopped matching the filters: the image that took its place goes on, so that the keys work for one after the other
    const { index, control } = focusedPlaceRef.current;
    const successor = place ? undefined : images[Math.min(index, images.length - 1)];
    const element = successor && container.querySelector<HTMLElement>(`[data-image-id="${CSS.escape(successor.id)}"] [data-tile-control="${control}"]`);
    if (element) element.focus({ preventScroll: true });
    else container.focus({ preventScroll: true });
  }, [virtualItems, effectiveActiveId, positionById, places, images]);

  const skeletonCount = Math.ceil(containerWidth / (targetRowHeight * 1.5));

  return (
    <div
      ref={parentRef}
      className="group/gallery absolute inset-0 overflow-auto p-2 pb-20 focus:outline-none"
      tabIndex={-1}
      role="group"
      aria-label="Image gallery"
      onKeyDown={handleKeyDown}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      onPointerDown={onPointerDown}
      onClick={onClick}
    >
      <div ref={contentRef} className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
        {virtualItems.map(({ index, start, size }) =>
          index < layout.rows.length ? (
            <Row key={index} top={start} height={layout.rows[index].height} first={places.firsts[index]} images={rowImageLists[index]} activeImageId={rowImageLists[index].some(({ id }) => id === effectiveActiveId) ? effectiveActiveId : null} store={choosing.store} {...look} />
          ) : (
            <div key="more" className="absolute left-0 top-0 flex w-full items-center justify-center" style={{ height: size, transform: `translateY(${start}px)` }}>
              {nextPageError ? (
                <div role="alert" className="flex flex-wrap items-center justify-center gap-3 px-4 text-sm text-gray-900">
                  <span className="flex items-center gap-2">
                    <AlertCircle className="size-4 text-red-600" />
                    More images could not be loaded. The ones above still work.
                  </span>
                  <Button variant="outline" size="sm" onClick={fetchNextPage}>
                    <RefreshCw />
                    Try again
                  </Button>
                </div>
              ) : (
                isFetchingNextPage && (
                  <div role="status" aria-label="Loading more images" className="flex size-full overflow-hidden" style={{ gap: GRID_SPACING, paddingBottom: GRID_SPACING }}>
                    {Array.from({ length: skeletonCount }, (_, place) => <span key={place} className="skeleton h-full flex-1 rounded-xs" />)}
                  </div>
                )
              )}
            </div>
          )
        )}
      </div>
    </div>
  );
}

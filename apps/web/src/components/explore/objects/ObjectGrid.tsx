/** Every object in a tile of its own shape, in rows that fill the width. Only the rows on screen are in the page. */

import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Button } from '@/components/ui/button';
import { AlertCircle, RefreshCw } from '@/components/ui/icons';
import { prefetchImages } from '@/hooks/useAuthenticatedImage';
import { useTileDrag } from '@/hooks/useTileDrag';
import { projectImagesApi } from '@/lib/data-management-client';
import { calculateJustifiedLayout } from '@/lib/justified-layout';
import { imageAt, lastAtOrBefore, placesOf } from '@/lib/justified-place';
import { tileRatioOf, widthsOf, type ExploreObject } from '@/lib/object-crops';
import type { Choosing } from '../gallery/useChoosing';
import { GRID_SPACING, type GridSize } from '../toolbar/gridSize';
import { cn } from '@/lib/utils';
import { CAPTION, ObjectTile } from './ObjectTile';
import type { Objects } from './useObjects';

/** The height of a full row, in px. The largest is about as large as the pictures the server makes. */
const TILES: Record<GridSize, number> = { xs: 72, s: 108, m: 150, l: 210, xl: 290 };
const ROWS_A_PAGE = 5;
/** Between the pictures of two rows. */
const BETWEEN_ROWS = CAPTION + GRID_SPACING;

interface ObjectGridProps {
  projectId: string;
  objects: Objects;
  gridSize: GridSize;
  choosing: Choosing;
  /** Whether there is anything to do with selected objects. Without it, all of a tile opens. */
  canChoose: boolean;
}

export function ObjectGrid({ projectId, objects: state, gridSize, choosing, canChoose }: ObjectGridProps) {
  const { objects, hasNextPage, isFetching, isFetchingNextPage, nextPageError, fetchNextPage, isBlack, openObject, refetch, openIndex, openPlace } = state;
  const view = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(view.current!);
    return () => observer.disconnect();
  }, []);

  const target = TILES[gridSize];
  const ratios = useMemo(() => objects.map((object) => tileRatioOf(object, isBlack)), [objects, isBlack]);
  const { layout, places, rowsOfWidths } = useMemo(() => {
    const shapes = room > 0 ? objects.map(({ id }, index) => ({ id, width: 0, height: 0, aspectRatio: ratios[index] })) : [];
    // Whole pixels, so that no picture is drawn between two
    const layout = calculateJustifiedLayout(shapes, { containerWidth: room, targetRowHeight: target, spacing: GRID_SPACING }).rows.map((row) => ({ ...row, exact: row.height, height: Math.max(1, Math.round(row.height)) }));
    const places = placesOf(layout, BETWEEN_ROWS);
    const rowsOfWidths = layout.map(({ images, exact }, row) => widthsOf(ratios.slice(places.firsts[row], places.firsts[row] + images.length), exact, GRID_SPACING));
    return { layout, places, rowsOfWidths };
  }, [objects, ratios, room, target]);
  const rowCount = layout.length;
  const rowOf = (index: number) => lastAtOrBefore(places.firsts, index);

  // eslint-disable-next-line react-hooks/incompatible-library -- As in VirtualizedImageGrid: the React Compiler is not part of this build.
  const rows = useVirtualizer({
    count: rowCount + (hasNextPage && rowCount > 0 ? 1 : 0),
    getScrollElement: () => view.current,
    estimateSize: (row) => (layout[row]?.height ?? target) + BETWEEN_ROWS,
    overscan: 2,
    useFlushSync: false,
  });

  /** The object that has the tab stop. */
  const [active, setActive] = useState(() => Math.max(0, objects.findIndex(({ id }) => id === state.startAt)));
  const activeIndex = Math.min(active, Math.max(0, objects.length - 1));
  useEffect(() => {
    rows.measure();
  }, [layout, rows]);
  // Other tiles leave the same object in sight: the one with the tab stop, or else the first on screen. The first layout begins at the one that was open last.
  const inSight = useRef({ active: activeIndex, from: activeIndex, to: activeIndex });
  const placesRef = useRef(places);
  useEffect(() => {
    placesRef.current = places;
  });
  useEffect(() => {
    if (room === 0) return;
    const { active, from, to } = inSight.current;
    const isActiveSeen = active >= from && active <= to;
    const at = isActiveSeen ? active : from;
    if (at > 0) rows.scrollToIndex(lastAtOrBefore(placesRef.current.firsts, at), { align: isActiveSeen ? 'center' : 'start' });
  }, [room, target, isBlack, rows]);
  useEffect(() => {
    if (!rows.range || rowCount === 0) return;
    const { startIndex, endIndex } = rows.range;
    inSight.current = { active: activeIndex, from: places.firsts[Math.min(startIndex, rowCount - 1)], to: (places.firsts[endIndex + 1] ?? objects.length) - 1 };
  });
  // Stepping through the objects in the large view takes the grid along
  useEffect(() => {
    if (openIndex >= 0) rows.scrollToIndex(lastAtOrBefore(places.firsts, openIndex), { align: 'auto' });
  }, [openIndex, places, rows]);

  const shown = rows.getVirtualItems();
  const lastRow = shown.at(-1)?.index ?? -1;
  useEffect(() => {
    if (rowCount > 0 && lastRow >= rowCount - 2 && hasNextPage && !isFetching && !nextPageError) fetchNextPage();
  }, [lastRow, rowCount, hasNextPage, isFetching, nextPageError, fetchNextPage]);
  useEffect(() => {
    if (lastRow < 0) return;
    const from = places.firsts[lastRow + 1];
    if (from === undefined) return;
    const next = objects.slice(from, places.firsts[lastRow + 3]).slice(0, 60);
    return prefetchImages(next.map((object) => projectImagesApi.cropUrl(projectId, object)));
  }, [lastRow, places, objects, projectId]);

  /** Gets the focus once its row is in the page. */
  const wanted = useRef<number | null>(null);
  /** The arrow keys go from checkbox to checkbox, or from button to button. */
  const control = useRef<'data-object' | 'data-select-object'>('data-object');
  const focusWanted = useCallback(() => {
    if (wanted.current === null) return;
    const tile = view.current?.querySelector<HTMLElement>(`[${control.current}="${wanted.current}"]`);
    if (!tile) return;
    wanted.current = null;
    tile.focus({ preventScroll: true });
  }, []);
  useEffect(focusWanted, [focusWanted, shown, activeIndex]);
  // After some steps in the large view, the place to go on is the object that was shown last. The view gives the focus back to the tile it was opened from, and this comes after it.
  const lastOpen = useRef<number | null>(null);
  useEffect(() => {
    if (openPlace === null && lastOpen.current !== null) {
      control.current = 'data-object';
      wanted.current = Math.min(lastOpen.current, objects.length - 1);
      setActive(wanted.current);
      focusWanted();
    }
    lastOpen.current = openPlace;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the view opens, steps or closes
  }, [openPlace, focusWanted]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey) return;
    const end = objects.length - 1;
    const row = rowOf(activeIndex);
    const first = places.firsts[row];
    /** The object above or below, where the middle of this one is. */
    const across = (by: number) => {
      const other = Math.min(Math.max(row + by, 0), rowCount - 1);
      if (other === row) return activeIndex;
      const { height } = layout[row];
      const middle = ratios.slice(first, activeIndex).reduce((left, ratio) => left + ratio * height + GRID_SPACING, 0) + (ratios[activeIndex] * height) / 2;
      return imageAt(middle, places.tops[other], layout, places, GRID_SPACING, (index) => ratios[index]);
    };
    const to: Record<string, number> = {
      ArrowRight: activeIndex + 1,
      ArrowLeft: activeIndex - 1,
      ArrowDown: across(1),
      ArrowUp: across(-1),
      PageDown: across(ROWS_A_PAGE),
      PageUp: across(-ROWS_A_PAGE),
      Home: event.ctrlKey ? 0 : first,
      End: event.ctrlKey ? end : first + layout[row].images.length - 1,
    };
    if (!(event.key in to)) return;
    event.preventDefault();
    control.current = (event.target as Element).hasAttribute('data-select-object') ? 'data-select-object' : 'data-object';
    const next = Math.min(Math.max(to[event.key], 0), end);
    if (next === activeIndex) return;
    wanted.current = next;
    setActive(next);
    rows.scrollToIndex(rowOf(next), { align: 'auto' });
  };

  const open = useRef(openObject);
  useEffect(() => {
    open.current = openObject;
  });
  const onOpen = useCallback((object: ExploreObject) => open.current(object), []);
  const { onPointerDown, onClick } = useTileDrag({
    ...choosing,
    view,
    indexAt: (x, y) => {
      const { top, bottom } = view.current!.getBoundingClientRect();
      const inner = content.current!.getBoundingClientRect();
      // Outside of the grid, the object at the nearest edge counts
      const inside = Math.min(Math.max(y, top), bottom - 1);
      return imageAt(x - inner.left, inside - inner.top, layout, places, GRID_SPACING, (index) => ratios[index]);
    },
    onOpen: (index) => objects[index] && openObject(objects[index]),
  });
  /** Where there is nothing to select for, every press opens. */
  const openPressed = (event: MouseEvent) => {
    const place = (event.target as Element).closest('[data-own-press]') ? undefined : (event.target as Element).closest<HTMLElement>('[data-index]')?.dataset.index;
    if (place !== undefined) openObject(objects[Number(place)]);
  };
  const [round, setRound] = useState(0);
  const onRetry = useCallback(() => {
    setRound((before) => before + 1);
    // An object without a picture may have been moved or deleted since
    void refetch();
  }, [refetch]);

  return (
    <div
      ref={view}
      role="group"
      aria-label="Objects"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onFocus={({ target }) => {
        const place = target.closest<HTMLElement>('[data-index]')?.dataset.index;
        if (place !== undefined) setActive(Number(place));
      }}
      onPointerDown={canChoose ? onPointerDown : undefined}
      onClick={canChoose ? onClick : openPressed}
      className={cn('group/gallery absolute inset-0 overflow-auto p-2 focus:outline-none', canChoose && 'pb-20')}
    >
      <div ref={content} className="relative w-full" style={{ height: rows.getTotalSize() }}>
        {shown.map(({ index: row, start }) =>
          row < rowCount ? (
            <div key={row} className="absolute left-0 top-0 flex" style={{ gap: GRID_SPACING, transform: `translateY(${start}px)` }}>
              {rowsOfWidths[row].map((width, column) => {
                const index = places.firsts[row] + column;
                const object = objects[index];
                return <ObjectTile key={object.id} projectId={projectId} object={object} index={index} width={width} height={layout[row].height} isBlack={isBlack} isActive={index === activeIndex} store={canChoose ? choosing.store : undefined} onOpen={onOpen} round={round} onRetry={onRetry} />;
              })}
            </div>
          ) : (
            <div key="more" className="absolute left-0 top-0 flex w-full items-center justify-center" style={{ height: target + BETWEEN_ROWS, transform: `translateY(${start}px)` }}>
              {nextPageError ? (
                <div role="alert" className="flex flex-wrap items-center justify-center gap-3 px-4 text-sm text-gray-900">
                  <span className="flex items-center gap-2">
                    <AlertCircle className="size-4 text-red-600" />
                    More objects could not be loaded. The ones above still work.
                  </span>
                  <Button variant="outline" size="sm" onClick={fetchNextPage}>
                    <RefreshCw />
                    Try again
                  </Button>
                </div>
              ) : (
                isFetchingNextPage && <ObjectSkeletons count={Math.floor((room + GRID_SPACING) / (target + GRID_SPACING))} width={target} />
              )}
            </div>
          )
        )}
      </div>
    </div>
  );
}

const ObjectSkeletons = ({ count, width }: { count: number; width: number }) => (
  <div role="status" aria-label="Loading objects" className="flex size-full flex-wrap content-start overflow-hidden" style={{ gap: GRID_SPACING }}>
    {Array.from({ length: count }, (_, place) => <span key={place} className="skeleton rounded-xs" style={{ width, height: width, marginBottom: CAPTION }} />)}
  </div>
);

/** Stands in for the first page. */
export const ObjectGridSkeleton = ({ gridSize }: { gridSize: GridSize }) => (
  <div className="h-full overflow-hidden p-2">
    <ObjectSkeletons count={120} width={TILES[gridSize]} />
  </div>
);

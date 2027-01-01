/** Every object as a square of the same size. Only the rows on screen are in the page. */

import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { AlertCircle, RefreshCw } from '@/components/ui/icons';
import { prefetchImages } from '@/hooks/useAuthenticatedImage';
import { projectImagesApi } from '@/lib/data-management-client';
import type { ExploreObject } from '@/lib/object-crops';
import { GRID_SPACING, type GridSize } from '../toolbar/gridSize';
import { CAPTION, ObjectTile } from './ObjectTile';
import type { Objects } from './useObjects';

/** The least width of a tile, in px. The largest is about as large as the pictures the server makes. */
const TILES: Record<GridSize, number> = { xs: 72, s: 108, m: 150, l: 210, xl: 290 };
const ROWS_A_PAGE = 5;

interface ObjectGridProps {
  projectId: string;
  objects: Objects;
  gridSize: GridSize;
}

export function ObjectGrid({ projectId, objects: state, gridSize }: ObjectGridProps) {
  const { objects, hasNextPage, isFetching, isFetchingNextPage, nextPageError, fetchNextPage, isBlack, openObject, refetch, openIndex, openPlace } = state;
  const view = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(view.current!);
    return () => observer.disconnect();
  }, []);

  const columns = Math.max(1, Math.floor((room + GRID_SPACING) / (TILES[gridSize] + GRID_SPACING)));
  // Whole pixels, so that no picture is drawn between two
  const width = Math.max(1, Math.floor((room - GRID_SPACING * (columns - 1)) / columns));
  const rowHeight = width + CAPTION + GRID_SPACING;
  const rowCount = room > 0 ? Math.ceil(objects.length / columns) : 0;

  // eslint-disable-next-line react-hooks/incompatible-library -- As in VirtualizedImageGrid: the React Compiler is not part of this build.
  const rows = useVirtualizer({
    count: rowCount + (hasNextPage && rowCount > 0 ? 1 : 0),
    getScrollElement: () => view.current,
    estimateSize: () => rowHeight,
    overscan: 2,
    useFlushSync: false,
  });

  /** The object that has the tab stop. */
  const [active, setActive] = useState(() => Math.max(0, objects.findIndex(({ id }) => id === state.startAt)));
  const activeIndex = Math.min(active, Math.max(0, objects.length - 1));
  // Another size of the tiles leaves the same object in sight, and the first layout begins at the one that was open last
  const activeRef = useRef(activeIndex);
  useEffect(() => {
    activeRef.current = activeIndex;
  });
  useEffect(() => {
    if (room === 0) return;
    rows.measure();
    if (activeRef.current > 0) rows.scrollToIndex(Math.floor(activeRef.current / columns), { align: 'center' });
  }, [room, rowHeight, columns, rows]);
  // Stepping through the objects in the large view takes the grid along
  useEffect(() => {
    if (openIndex >= 0) rows.scrollToIndex(Math.floor(openIndex / columns), { align: 'auto' });
  }, [openIndex, columns, rows]);

  const shown = rows.getVirtualItems();
  const lastRow = shown.at(-1)?.index ?? -1;
  useEffect(() => {
    if (rowCount > 0 && lastRow >= rowCount - 2 && hasNextPage && !isFetching && !nextPageError) fetchNextPage();
  }, [lastRow, rowCount, hasNextPage, isFetching, nextPageError, fetchNextPage]);
  useEffect(() => {
    if (lastRow < 0) return;
    const next = objects.slice((lastRow + 1) * columns, (lastRow + 3) * columns).slice(0, 60);
    return prefetchImages(next.map((object) => projectImagesApi.cropUrl(projectId, object)));
  }, [lastRow, columns, objects, projectId]);

  /** Gets the focus once its row is in the page. */
  const wanted = useRef<number | null>(null);
  const focusWanted = useCallback(() => {
    if (wanted.current === null) return;
    const tile = view.current?.querySelector<HTMLElement>(`[data-object="${wanted.current}"]`);
    if (!tile) return;
    wanted.current = null;
    tile.focus({ preventScroll: true });
  }, []);
  useEffect(focusWanted, [focusWanted, shown, activeIndex]);
  // After some steps in the large view, the place to go on is the object that was shown last. The view gives the focus back to the tile it was opened from, and this comes after it.
  const lastOpen = useRef<number | null>(null);
  useEffect(() => {
    if (openPlace === null && lastOpen.current !== null) {
      wanted.current = Math.min(lastOpen.current, objects.length - 1);
      setActive(wanted.current);
      focusWanted();
    }
    lastOpen.current = openPlace;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the view opens, steps or closes
  }, [openPlace, focusWanted]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey) return;
    const inRow = activeIndex % columns;
    const end = objects.length - 1;
    const to: Record<string, number> = {
      ArrowRight: activeIndex + 1,
      ArrowLeft: activeIndex - 1,
      ArrowDown: activeIndex + columns,
      ArrowUp: activeIndex - columns,
      PageDown: activeIndex + columns * ROWS_A_PAGE,
      PageUp: activeIndex - columns * ROWS_A_PAGE,
      Home: event.ctrlKey ? 0 : activeIndex - inRow,
      End: event.ctrlKey ? end : activeIndex - inRow + columns - 1,
    };
    if (!(event.key in to)) return;
    event.preventDefault();
    const next = Math.min(Math.max(to[event.key], 0), end);
    if (next === activeIndex) return;
    wanted.current = next;
    setActive(next);
    rows.scrollToIndex(Math.floor(next / columns), { align: 'auto' });
  };

  const open = useRef(openObject);
  useEffect(() => {
    open.current = openObject;
  });
  const onOpen = useCallback((object: ExploreObject) => open.current(object), []);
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
        const index = target.getAttribute('data-object');
        if (index !== null) setActive(Number(index));
      }}
      className="absolute inset-0 overflow-auto p-2 focus:outline-none"
    >
      <div className="relative w-full" style={{ height: rows.getTotalSize() }}>
        {shown.map(({ index: row, start }) =>
          row < rowCount ? (
            <div key={row} className="absolute left-0 top-0 flex" style={{ gap: GRID_SPACING, transform: `translateY(${start}px)` }}>
              {objects.slice(row * columns, (row + 1) * columns).map((object, column) => {
                const index = row * columns + column;
                return <ObjectTile key={object.id} projectId={projectId} object={object} index={index} width={width} isBlack={isBlack} isActive={index === activeIndex} onOpen={onOpen} round={round} onRetry={onRetry} />;
              })}
            </div>
          ) : (
            <div key="more" className="absolute left-0 top-0 flex w-full items-center justify-center" style={{ height: rowHeight, transform: `translateY(${start}px)` }}>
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
                isFetchingNextPage && <ObjectSkeletons count={columns} width={width} />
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

/** Keeps the filters and the display in the address, and applies a view that a link brings in. */

import { useCallback, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import {
    exploreViewToFilterState,
    useExploreUrlSync,
    type ExploreView,
    type ExploreViewDisplay,
} from '@/hooks/useExploreUrlSync';
import type { GridSize } from '../toolbar';
import type { ExploreFilterState } from './useExploreFilterState';

/** `useGridSize`'s own default. A density equal to it is what a link's recipient gets anyway, so it is not worth encoding into a shared view. */
const DEFAULT_VIEW_DENSITY = 'm';

interface SavedViewOptions {
  filterState: ExploreFilterState;
  gridSize: GridSize;
  setGridSize: (size: GridSize) => void;
  includeBboxes: boolean;
  includePolygons: boolean;
}

export function useSavedView({ filterState, gridSize, setGridSize, includeBboxes, includePolygons }: SavedViewOptions) {
  const { filters, setFilters, setSelectedTaskIds, setSelectedJobId, setIsAnnotatedFilter, setSearch } = filterState;

  /**
   * Saved views (G12). The URL carries a versioned, validated encoding of the filter contract plus
   * display preferences. Writes use `replace`, so adjusting a filter does not push a history entry;
   * Back and Forward move between views a user actually navigated to, and each one is re-applied
   * here. Display state is restored separately because it never changes which images match.
   */
  const applyView = useCallback(
    (view: ExploreView) => {
      const { sidebar, toolbar } = exploreViewToFilterState(view);
      setFilters((prev) => ({ ...prev, ...sidebar }));
      setSelectedTaskIds(toolbar.taskIds ?? []);
      setSelectedJobId(toolbar.jobId);
      setIsAnnotatedFilter(toolbar.isAnnotated);
      setSearch(toolbar.search ?? '');
      if (view.display?.density) setGridSize(view.display.density);
    },
    [setFilters, setGridSize, setSelectedTaskIds, setSelectedJobId, setIsAnnotatedFilter, setSearch]
  );

  /**
   * Display preferences worth carrying in a link, which means the ones that differ from what a
   * recipient would get anyway. Sending all three unconditionally made the view never empty, so the
   * URL carried a `view` param even with zero filters and the write below always had something to
   * write — including over an incoming link that could not be read (G12).
   */
  const viewDisplay = useMemo(() => {
    const display: ExploreViewDisplay = {};
    if (gridSize !== DEFAULT_VIEW_DENSITY) display.density = gridSize;
    if (!includeBboxes) display.showBboxes = false;
    if (!includePolygons) display.showPolygons = false;
    return Object.keys(display).length > 0 ? display : undefined;
  }, [gridSize, includeBboxes, includePolygons]);

  const {
    viewError: incomingViewError,
    dismissViewError,
    buildShareUrl,
  } = useExploreUrlSync({
    filters,
    display: viewDisplay,
    onApplyView: applyView,
  });

  /**
   * The decode error is latched at mount rather than read live from the hook. It is derived from the
   * `view` param, and the same hook rewrites that param to describe the current gallery — a locally
   * persisted grid density is enough to make it write one — so the explanation of why a pasted link
   * could not be restored would be gone before anyone could read it. The first render, before that
   * write, is the only moment it is reliably visible; a later one (Back onto a bad view) is taken
   * too. Only the user's dismissal clears the message, and only that message.
   */
  const [initialViewError] = useState(() => incomingViewError);
  const [dismissedViewError, setDismissedViewError] = useState<string | null>(null);
  const latestViewError = incomingViewError ?? initialViewError;
  const viewError =
    latestViewError && latestViewError !== dismissedViewError ? latestViewError : null;

  const handleDismissViewError = useCallback(() => {
    setDismissedViewError(latestViewError);
    dismissViewError();
  }, [latestViewError, dismissViewError]);

  const handleCopyViewLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(buildShareUrl());
      toast.success('View link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  }, [buildShareUrl]);

  return { viewError, handleDismissViewError, handleCopyViewLink, buildShareUrl };
}

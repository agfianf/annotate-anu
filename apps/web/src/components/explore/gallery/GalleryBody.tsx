/** The gallery, or what stands in for it while there is nothing to show. */

import { useNavigate } from '@tanstack/react-router';
import type { ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { Image as ImageIcon, Plus, Search } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { VirtualizedImageGrid } from '../VirtualizedImageGrid';

/** Widths over heights of the placeholder tiles, so the skeleton looks like the justified rows it becomes. */
const PLACEHOLDER_RATIOS = [1.5, 1.33, 0.75, 1.78, 1.33, 1, 1.5, 0.67, 1.78, 1.33, 1.5, 1.2];

function GallerySkeleton({ rowHeight }: { rowHeight: number }) {
  return (
    <div role="status" className="flex h-full flex-wrap content-start gap-1.5 overflow-hidden p-2">
      <span className="sr-only">Loading images</span>
      {Array.from({ length: 60 }, (_, index) => {
        const ratio = PLACEHOLDER_RATIOS[(index * 5) % PLACEHOLDER_RATIOS.length];
        return <div key={index} className="skeleton rounded-xs" style={{ height: rowHeight, flexGrow: ratio, flexBasis: rowHeight * ratio }} />;
      })}
    </div>
  );
}

interface GalleryBodyProps extends ComponentProps<typeof VirtualizedImageGrid> {
  projectId: string;
  /** Another number starts at the first row again. */
  topKey: number;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  isRetrying: boolean;
  isPending: boolean;
  isFiltered: boolean;
  onClearFilters: () => void;
}

export function GalleryBody({ projectId, topKey, isLoading, error, onRetry, isRetrying, isPending, isFiltered, onClearFilters, ...grid }: GalleryBodyProps) {
  const navigate = useNavigate();
  if (isLoading) return <GallerySkeleton rowHeight={grid.targetRowHeight} />;
  if (grid.images.length > 0) {
    return (
      <div className={`relative flex-1 overflow-hidden transition-opacity duration-150 ${isPending ? 'opacity-60' : ''}`} aria-busy={isPending}>
        <VirtualizedImageGrid key={topKey} {...grid} />
      </div>
    );
  }
  if (error) return <ErrorState title="Could not load the images" error={error} onRetry={onRetry} isRetrying={isRetrying} className="my-auto" />;
  if (isFiltered) {
    return (
      <EmptyState icon={Search} title="No image matches these filters" className="my-auto" action={<Button variant="outline" onClick={onClearFilters}>Clear filters</Button>}>
        Remove one of the filters above, or clear them all.
      </EmptyState>
    );
  }
  return (
    <EmptyState
      icon={ImageIcon}
      title="This project has no images yet"
      className="my-auto"
      action={
        <Button onClick={() => navigate({ to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'tasks' } })}>
          <Plus />
          Go to tasks
        </Button>
      }
    >
      Create a task to upload images or take them from a storage. They appear here as soon as they are in.
    </EmptyState>
  );
}

/** The objects, or what stands in for them while there is nothing to show. */

import { Button } from '@/components/ui/button';
import { Search, Shapes } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import type { Choosing } from '../gallery/useChoosing';
import type { GridSize } from '../toolbar/gridSize';
import { ObjectGrid, ObjectGridSkeleton } from './ObjectGrid';
import type { Objects } from './useObjects';

interface ObjectsBodyProps {
  projectId: string;
  objects: Objects;
  gridSize: GridSize;
  choosing: Choosing;
  canChoose: boolean;
  isFiltered: boolean;
  onClearFilters: () => void;
  onShowImages: () => void;
}

export function ObjectsBody({ projectId, objects, gridSize, choosing, canChoose, isFiltered, onClearFilters, onShowImages }: ObjectsBodyProps) {
  if (objects.isLoading) return <ObjectGridSkeleton gridSize={gridSize} />;
  if (objects.objects.length > 0) {
    return (
      <div className={`relative flex-1 overflow-hidden transition-opacity duration-150 ${objects.isPending ? 'opacity-60' : ''}`} aria-busy={objects.isPending}>
        <ObjectGrid key={objects.list} projectId={projectId} objects={objects} gridSize={gridSize} choosing={choosing} canChoose={canChoose} />
      </div>
    );
  }
  if (objects.error) return <ErrorState title="Could not load the objects" error={objects.error} onRetry={() => void objects.refetch()} isRetrying={objects.isFetching} className="my-auto" />;
  if (isFiltered) {
    return (
      <EmptyState icon={Search} title="No object matches these filters" className="my-auto" action={<Button variant="outline" onClick={onClearFilters}>Clear filters</Button>}>
        Remove one of the filters above, or clear them all.
      </EmptyState>
    );
  }
  return (
    <EmptyState icon={Shapes} title="This project has no boxes or polygons yet" className="my-auto" action={<Button variant="outline" onClick={onShowImages}>Show the images</Button>}>
      Each one appears here on its own as soon as it is saved.
    </EmptyState>
  );
}

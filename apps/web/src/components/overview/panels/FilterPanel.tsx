/** How many images meet a filter that was saved in Explore, and the first three of them. */

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { PanelError } from '@/components/home/parts';
import { Preview } from '@/components/ui/Preview';
import { exploreImagesQuery } from '@/lib/explore-queries';
import { filterSnapshotToContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import { savedFiltersQuery, type SavedFilter } from '@/lib/saved-filters';
import type { PanelProps } from '../panel';

const PICTURES = 3;
const bodyClass = 'p-4 sm:px-6 sm:py-5';

export default function FilterPanel({ project, panel }: PanelProps) {
  const query = useQuery(savedFiltersQuery(project.id));
  const filter = query.data?.find(({ id }) => id === panel.filter_id);
  if (query.isError && !query.data) return <PanelError title="Could not load the filters" query={query} />;
  if (!query.data) return <Loading />;
  if (!filter) return <p className={`text-sm text-gray-600 ${bodyClass}`}>{panel.filter_id ? 'This filter was deleted. With Edit you can choose another one.' : 'With Edit you choose which filter this panel shows.'}</p>;
  return <Found key={filter.id} projectId={project.id} filter={filter} />;
}

function Found({ projectId, filter }: { projectId: number; filter: SavedFilter }) {
  const query = useInfiniteQuery(exploreImagesQuery(String(projectId), filterSnapshotToContract(filter.filter_config), { includeBboxes: true, includePolygons: true }, PICTURES));
  if (query.isError && !query.data) return <PanelError title="Could not count the images" query={query} />;
  const page = query.data?.pages[0];
  if (!page) return <Loading />;
  return (
    <div className={bodyClass}>
      <h3 className="type-finding text-gray-900">{page.total === 0 ? 'No image' : plural(page.total, 'image')} in “{filter.name}”</h3>
      <p className="mb-3.5 text-sm text-gray-600">{filter.description || 'A filter that was saved in Explore.'}</p>
      {page.images.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          {page.images.slice(0, PICTURES).map((image) => (
            <Preview key={image.id} picture={{ ...image, annotation_summary: image.annotation_summary ?? null }} className="aspect-[1.1] rounded-xs" />
          ))}
        </div>
      )}
    </div>
  );
}

const Loading = () => (
  <div role="status" aria-label="Loading the images" className={bodyClass}>
    <div className="skeleton h-5 w-64 max-w-full" />
    <div className="skeleton mt-3 h-[150px]" />
  </div>
);

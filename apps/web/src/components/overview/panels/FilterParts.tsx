/** Around the panel of a filter: the choice of the filter while the board is edited, and the link to its images. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Choice } from '@/components/ui/Choice';
import { encodeExploreView } from '@/hooks/useExploreUrlSync';
import { describeError } from '@/lib/api-error';
import { filterSnapshotToContract } from '@/lib/explore-filter-contract';
import type { BoardPanel } from '@/lib/overview-client';
import { savedFiltersQuery } from '@/lib/saved-filters';
import type { PanelProps } from '../panel';

export function FilterChoice({ project, panel, onChange }: PanelProps & { onChange: (to: Partial<BoardPanel>) => void }) {
  const { data: filters, error } = useQuery(savedFiltersQuery(project.id));
  const isThere = filters?.some(({ id }) => id === panel.filter_id);
  return (
    <div className="flex min-h-[52px] flex-wrap items-center gap-2.5 border-b border-rule px-4 py-2 text-sm text-gray-900 sm:px-6">
      {filters?.length ? (
        <>
          <span aria-hidden="true">Show</span>
          <Choice label="Which filter" value={isThere ? panel.filter_id! : ''} onChange={(filter_id) => onChange({ filter_id })} className="max-w-64">
            {!isThere && (
              <option value="" disabled>
                Choose a filter
              </option>
            )}
            {filters.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Choice>
        </>
      ) : (
        <span className="text-gray-600">{filters ? 'Nobody has saved a filter in this project yet.' : error ? `The filters could not be read. ${describeError(error)}` : 'Loading the filters'}</span>
      )}
    </div>
  );
}

export function FilterEnd({ project, panel }: PanelProps) {
  const { data: filters } = useQuery(savedFiltersQuery(project.id));
  const filter = filters?.find(({ id }) => id === panel.filter_id);
  if (!filter) return null;
  return (
    <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'explore', view: encodeExploreView({ filters: filterSnapshotToContract(filter.filter_config) }) }} className="hover:underline">
      Show in Explore
    </Link>
  );
}

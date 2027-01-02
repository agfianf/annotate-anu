/** Around the panel of a filter: the choice of the filter while the board is edited, where maintainers can also delete one, and the link to its images. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/Choice';
import { Trash2 } from '@/components/ui/icons';
import { encodeExploreView } from '@/hooks/useExploreUrlSync';
import { describeError } from '@/lib/api-error';
import { filterSnapshotToContract } from '@/lib/explore-filter-contract';
import type { BoardPanel } from '@/lib/overview-client';
import { deleteFilter, savedFiltersKey, savedFiltersQuery } from '@/lib/saved-filters';
import { isMaintainer, type PanelProps } from '../panel';

export function FilterChoice({ project, panel, onChange }: PanelProps & { onChange: (to: Partial<BoardPanel>) => void }) {
  const { data: filters, error } = useQuery(savedFiltersQuery(project.id));
  const client = useQueryClient();
  const [isAsking, setIsAsking] = useState(false);
  const chosen = filters?.find(({ id }) => id === panel.filter_id);
  const remove = async () => {
    if (!chosen) return;
    try {
      await deleteFilter(project.id, chosen.id);
      toast.success(`“${chosen.name}” is deleted`);
    } catch (reason) {
      toast.error(`“${chosen.name}” was not deleted. ${describeError(reason)}`);
    }
    // Also after a failure: somebody else may have deleted it
    await client.invalidateQueries({ queryKey: savedFiltersKey(project.id) });
  };
  return (
    <div className="flex min-h-[52px] flex-wrap items-center gap-2.5 border-b border-rule px-4 py-2 text-sm text-gray-900 sm:px-6">
      {filters?.length ? (
        <>
          <span aria-hidden="true">Show</span>
          <Choice label="Which filter" value={chosen?.id ?? ''} onChange={(filter_id) => onChange({ filter_id })} className="max-w-64">
            {!chosen && (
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
          {chosen && isMaintainer(project.user_role) && (
            <Button variant="ghost" size="icon" className="size-8 text-gray-600" aria-label={`Delete the filter ${chosen.name}`} title="Delete this filter" onClick={() => setIsAsking(true)}>
              <Trash2 />
            </Button>
          )}
        </>
      ) : (
        <span className="text-gray-600">{filters ? 'Nobody has saved a filter in this project yet. Filter the images in Explore, then choose Save filter.' : error ? `The filters could not be read. ${describeError(error)}` : 'Loading the filters'}</span>
      )}
      <ConfirmationModal
        isOpen={isAsking} onClose={() => setIsAsking(false)} onConfirm={remove} isDangerous
        title="Delete this filter?" confirmText="Delete the filter"
        message={`“${chosen?.name}” goes away for everybody in this project, also on the boards that show it. The images and their annotations stay.`}
      />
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

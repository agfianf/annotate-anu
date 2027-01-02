/** The temporary sets of the project, as in the menu of Explore. */

import { useQuery } from '@tanstack/react-query';
import { SetsRoom } from '@/components/explore/toolbar/SetsRoom';
import { PanelError } from '@/components/home/parts';
import { SetList } from '@/components/sets/SetList';
import { useSets } from '@/hooks/useSets';
import { isRefused } from '@/lib/overview-figures';
import { setsQuery } from '@/lib/set-queries';
import type { PanelProps } from '../panel';
import { WholeProject } from './figure-parts';

const HEIGHT = 'h-[22.5rem]';

export function SetsPanel({ project }: PanelProps) {
  const query = useQuery(setsQuery(String(project.id)));
  const sets = useSets(String(project.id));
  if (sets.isKnown) return <div className={`flex flex-col ${sets.working.length + sets.archived.length > 0 ? HEIGHT : ''}`}><SetList sets={sets} onOpen={sets.open} /></div>;
  if (isRefused(query.error)) return <div className="p-4 sm:px-6 sm:py-5"><WholeProject /></div>;
  if (query.error) return <PanelError title="Could not load the temporary sets" query={query} />;
  return (
    <div role="status" aria-label="Loading" className={HEIGHT}>
      <div className="h-10 border-b border-rule bg-band" />
      {[1, 2, 3].map((row) => (
        <div key={row} className="space-y-2 border-b border-rule px-4 py-3">
          <div className="skeleton h-4 w-48" />
          <div className="skeleton h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

export function SetsEnd({ project }: PanelProps) {
  const { isKnown, working, archived, limit } = useSets(String(project.id));
  return isKnown ? <SetsRoom count={working.length + archived.length} limit={limit} /> : null;
}

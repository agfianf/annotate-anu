/** The projects that changed last and how far they are. */

import { Link } from '@tanstack/react-router';
import { ProjectShape } from '@/components/projects/ProjectShape';
import { Panel } from '@/components/ui/Panel';
import { ProgressBar } from '@/components/ui/ProgressBar';
import type { Project } from '@/lib/api-client';
import type { ProjectOverview } from '@/lib/previews';
import { cn } from '@/lib/utils';
import { PROJECT_ROWS } from './home';
import { PanelError, type Failed } from './parts';

const rowClass = 'flex items-center gap-4 px-4 py-[11px] sm:px-6';

interface ProgressPanelProps {
  /** Those to show. Missing while they load. */
  projects: Project[] | undefined;
  /** How many there are. */
  count: number;
  overviews: ReadonlyMap<number, ProjectOverview> | undefined;
  failed?: Failed;
  /** The panel has the whole width, so its rows stand in two columns. */
  isWide?: boolean;
  className?: string;
}

export function ProgressPanel({ projects, count, overviews, failed, isWide, className }: ProgressPanelProps) {
  // The lines between the rows are the ground showing through, so that one and two columns share them
  const listClass = cn('grid grid-cols-1 gap-px bg-rule', isWide && 'lg:grid-cols-2');
  return (
    <Panel
      id="progress-heading"
      title="Progress"
      className={className}
      end={
        <Link to="/dashboard/projects" className="hover:underline">
          {count > PROJECT_ROWS ? `All ${count.toLocaleString()} projects` : 'All projects'}
        </Link>
      }
    >
      {failed ? (
        <PanelError title="Could not load the progress" query={failed} />
      ) : !projects || !overviews ? (
        <div role="status" aria-label="Loading" className={listClass}>
          {Array.from({ length: PROJECT_ROWS }, (_, index) => (
            <div key={index} className={cn(rowClass, 'h-[58px] bg-white')}>
              <div className="skeleton size-8 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-32" />
                <div className="skeleton h-2.5 w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        // Its last line lies on the one between the panels, or closes the list where the panel is taller
        <ul className={cn(listClass, '-mb-px border-b border-rule')}>
          {projects.map(({ id, name }) => {
            const { annotated_images: done = 0, total_images: total = 0 } = overviews.get(id) ?? {};
            return (
              <li key={id} className="bg-white">
                <Link to="/dashboard/projects/$projectId" params={{ projectId: String(id) }} className={cn(rowClass, 'group hover:bg-band focus-visible:-outline-offset-2')}>
                  <ProjectShape id={id} className="size-8 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="mb-1.5 flex items-center justify-between gap-3">
                      <span title={name} className="type-name truncate text-gray-900">
                        {name}
                      </span>
                      <span className="type-figure shrink-0 text-gray-900">
                        {total > 0 ? (
                          <>
                            {done.toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()}</span>
                          </>
                        ) : (
                          <span className="text-gray-600">{overviews.has(id) ? 'no images yet' : '–'}</span>
                        )}
                      </span>
                    </span>
                    <ProgressBar done={done} total={total} />
                  </span>
                </Link>
              </li>
            );
          })}
          {isWide && projects.length % 2 === 1 && <li aria-hidden="true" className="bg-white max-lg:hidden" />}
        </ul>
      )}
    </Panel>
  );
}

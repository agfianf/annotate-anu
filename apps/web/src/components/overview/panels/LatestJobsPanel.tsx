/** The jobs somebody worked in last, with a picture of the newest. */

import { PanelError } from '@/components/home/parts';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Eye } from '@/components/ui/icons';
import { Preview } from '@/components/ui/Preview';
import { formatRelativeTime } from '@/lib/format';
import { overviewJobsQuery } from '@/lib/overview-client';
import { jobTitle, latestDetail, latestJobs } from '@/lib/overview-work';
import { previewsQuery } from '@/lib/previews';
import { cn } from '@/lib/utils';
import { useOverview } from '../actions';
import type { PanelProps } from '../panel';
import { Found } from './WorkParts';
import { PADDED, ROW } from './work-parts';

const JOBS = 3;
/** On a wide panel the picture stands beside the jobs. */
const LAYOUT = '@min-[640px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]';
const PICTURE = 'h-[172px] w-full @min-[640px]:h-full';

export function LatestJobsPanel({ project }: PanelProps) {
  const { peekJob } = useOverview();
  const query = useQuery(overviewJobsQuery(project.id));
  const jobs = query.data && latestJobs(query.data.tasks, JOBS);
  const newest = jobs?.[0]?.job.id;
  const pictures = useQuery(previewsQuery('jobs', newest === undefined ? [] : [newest], 1));
  // Without one, the jobs have the panel for themselves
  const picture = pictures.data ? (pictures.data[String(newest)]?.[0] ?? null) : pictures.isError ? null : undefined;
  if (!jobs && query.error) return <PanelError title="Could not load the jobs" query={query} />;
  if (jobs?.length === 0) return <Found className={PADDED} detail="The jobs that somebody worked in last will be here.">Nobody has started a job yet</Found>;
  return (
    <div className="@container h-full">
      <div {...(!jobs && { role: 'status', 'aria-label': 'Loading' })} className={cn('grid h-full grid-cols-[minmax(0,1fr)] content-start', picture !== null && LAYOUT)}>
        {!jobs ? (
          <div className={cn('skeleton rounded-none', PICTURE)} />
        ) : (
          picture !== null && (
            <button type="button" onClick={() => peekJob(newest!)} aria-label={`Look at job ${newest}`} className="block focus-visible:-outline-offset-2">
              <Preview picture={picture} size="3x" className={PICTURE} />
            </button>
          )
        )}
        <ul>
          {(jobs ?? Array.from({ length: JOBS }, () => undefined)).map((one, index) => (
            <li key={one?.job.id ?? index} className={cn(ROW, 'flex min-h-[57px] items-center gap-4 py-2')}>
              {one ? (
                <>
                  <span className="min-w-0 flex-1">
                    <span title={jobTitle(one.job.id, one.task.name)} className="type-name block truncate text-gray-900">
                      {jobTitle(one.job.id, one.task.name)}
                    </span>
                    <span title={latestDetail(one.job, formatRelativeTime)} className="block truncate text-xs text-gray-600">
                      {latestDetail(one.job, formatRelativeTime)}
                    </span>
                  </span>
                  <Button variant="open" size="sm" aria-label={`Peek at job ${one.job.id}`} onClick={() => peekJob(one.job.id)}>
                    <Eye />
                    Peek
                  </Button>
                </>
              ) : (
                <>
                  <span className="flex-1 space-y-2">
                    <span className="skeleton block h-4 w-40 max-w-full" />
                    <span className="skeleton block h-3 w-28 max-w-full" />
                  </span>
                  <span className="skeleton h-9 w-20" />
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

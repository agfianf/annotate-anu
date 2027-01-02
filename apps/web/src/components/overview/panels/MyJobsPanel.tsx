/** What is assigned to the user, each with its next step. */

import { PanelError } from '@/components/home/parts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { buttonVariants } from '@/components/ui/button-variants';
import { ProgressLine } from '@/components/ui/ProgressBar';
import { StatusDot } from '@/components/ui/StatusDot';
import { useAuth } from '@/contexts/AuthContext';
import { overviewJobsQuery } from '@/lib/overview-client';
import { jobTitle, mineFinding, myDetail, myJobs, myStep, type JobInTask } from '@/lib/overview-work';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';
import type { PanelProps } from '../panel';
import { SendJobButton } from './SendJobButton';
import { Found, MoreButton } from './WorkParts';
import { PADDED, ROW, useSome } from './work-parts';

const JOBS = 5;
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-2.5 @min-[640px]:min-h-[57px] @min-[640px]:grid-cols-[minmax(0,1fr)_104px_132px_136px] @min-[640px]:py-2 @min-[1000px]:grid-cols-[minmax(0,1fr)_120px_280px_136px] @min-[1000px]:gap-x-6';

function MyJob({ item: { job, task }, projectId }: { item: JobInTask; projectId: number }) {
  const title = jobTitle(job.id, task.name);
  const isBack = isReturned(job);
  const step = myStep(job);
  const place = '@min-[640px]:col-start-4';
  return (
    <li className={cn(ROW, COLUMNS)}>
      <span className="min-w-0">
        <span title={title} className="type-name block truncate text-gray-900">
          {title}
        </span>
        <span title={myDetail(job)} className={cn('block text-xs text-gray-600 [overflow-wrap:anywhere]', isBack ? 'line-clamp-3' : 'truncate')}>
          {myDetail(job)}
        </span>
      </span>
      <span className="col-span-2 flex items-center gap-4 @min-[640px]:contents">
        <StatusDot status={isBack ? 'rejected' : job.status} className="@max-[640px]:w-27 @max-[640px]:shrink-0" />
        <ProgressLine done={job.annotated_images} total={job.total_images} className="flex-1" />
      </span>
      {step === 'Send to review' ? (
        <SendJobButton jobId={job.id} projectId={projectId} className={cn('row-start-1 col-start-2', place)} />
      ) : (
        <Link to="/annotation" search={{ jobId: String(job.id) }} aria-label={`${step} job ${job.id}`} className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'col-start-2 row-start-1 min-w-22', place)}>
          {step}
        </Link>
      )}
    </li>
  );
}

export function MyJobsPanel({ project }: PanelProps) {
  const { user } = useAuth();
  const query = useQuery(overviewJobsQuery(project.id));
  const jobs = query.data && myJobs(query.data.tasks, user?.id);
  const { some, more } = useSome(jobs ?? [], JOBS);
  if (!jobs && query.error) return <PanelError title="Could not load your jobs" query={query} />;
  if (!jobs) {
    return (
      <div role="status" aria-label="Loading" className="@container pt-4 sm:pt-5">
        <div className="skeleton mx-4 mb-2 h-[26px] w-44 sm:mx-6" />
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className={cn(ROW, 'flex h-[97px] items-center @min-[640px]:h-[57px] justify-between gap-4')}>
            <div className="skeleton h-4 w-40" />
            <div className="skeleton h-9 w-28" />
          </div>
        ))}
      </div>
    );
  }
  if (jobs.length === 0) {
    return (
      <Found className={PADDED} detail="Whoever manages the project can give you one.">
        {mineFinding(0)}
      </Found>
    );
  }
  return (
    <div className="@container pt-4 sm:pt-5">
      <Found className="px-4 pb-1.5 sm:px-6">{mineFinding(jobs.length)}</Found>
      <ul>
        {some.map((item) => (
          <MyJob key={item.job.id} item={item} projectId={project.id} />
        ))}
      </ul>
      <MoreButton {...more} noun="job" className="border-t border-rule px-4 py-2.5 sm:px-6" />
    </div>
  );
}

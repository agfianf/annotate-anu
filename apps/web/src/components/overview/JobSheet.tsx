/** A look at a job: its pictures with their shapes, how far it is and who worked on it. It only reads, so the job is not started and nothing in it changes. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { PanelError } from '@/components/home/parts';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { ChevronLeft, ChevronRight, Images } from '@/components/ui/icons';
import { EmptyState } from '@/components/ui/PageState';
import { Preview } from '@/components/ui/Preview';
import { ProgressLine } from '@/components/ui/ProgressBar';
import { StatusDot } from '@/components/ui/StatusDot';
import { formatRelativeTime, plural } from '@/lib/format';
import { overviewJobsQuery } from '@/lib/overview-client';
import { previewsQuery } from '@/lib/previews';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';
import { jobName, jobsOf, latestFirst, type FoundJob } from './jobs';
import { SideSheet } from './SideSheet';

/** As many as fit in one row below the large one. */
const PICTURES = 5;

interface JobSheetProps {
  projectId: number;
  /** The job, `latest` for the one somebody worked on last, null when it is closed. */
  job: number | 'latest' | null;
  onJob: (jobId: number) => void;
  onClose: () => void;
}

export function JobSheet({ projectId, job: chosen, onJob, onClose }: JobSheetProps) {
  const query = useQuery({ ...overviewJobsQuery(projectId), enabled: chosen !== null });
  const jobs = query.data && jobsOf(query.data.tasks);
  const job = jobs && (chosen === 'latest' ? latestFirst(jobs)[0] : jobs.find(({ id }) => id === chosen));
  const at = job && jobs ? jobs.findIndex(({ id }) => id === job.id) : -1;
  const turn = (by: -1 | 1, name: string, Icon: typeof ChevronLeft) => {
    const next = at < 0 ? undefined : jobs?.[at + by];
    return (
      <Button variant="ghost" size="icon" aria-label={name} title={name} aria-disabled={!next} className="aria-disabled:cursor-default aria-disabled:opacity-40" onClick={() => next && onJob(next.id)}>
        <Icon />
      </Button>
    );
  };
  return (
    <SideSheet
      isOpen={chosen !== null}
      onClose={onClose}
      label="A look at a job"
      title={job ? jobName(job) : 'Last job'}
      badge={
        <div className="flex flex-1 justify-end">
          {turn(-1, 'Job before', ChevronLeft)}
          {turn(1, 'Next job', ChevronRight)}
        </div>
      }
      footer={
        job && (
          <>
            <p className="mr-auto text-xs text-gray-600">Looking does not start the job or change it.</p>
            <Link to="/annotation" search={{ jobId: String(job.id) }} preload={false} className={buttonVariants({ className: 'shrink-0' })}>
              Open job {job.id}
            </Link>
          </>
        )
      }
    >
      {job ? (
        <Look key={job.id} job={job} />
      ) : query.isError && !query.data ? (
        <PanelError title="Could not load the jobs" query={query} />
      ) : query.data ? (
        <EmptyState icon={Images} title={chosen === 'latest' ? 'There are no jobs yet' : 'This job is no longer here'}>
          {chosen === 'latest' ? 'They come with the first task.' : 'It was archived or deleted.'}
        </EmptyState>
      ) : (
        <div role="status" aria-label="Loading the job" className="skeleton aspect-[3/2] w-full" />
      )}
    </SideSheet>
  );
}

function Look({ job }: { job: FoundJob }) {
  const [index, setIndex] = useState(0);
  const query = useQuery(previewsQuery('jobs', [job.id], PICTURES));
  const pictures = query.data ? (query.data[job.id] ?? []) : undefined;
  const shown = pictures?.[index];
  const summary = shown?.annotation_summary;
  const person = job.worked_by ?? job.assignee;
  return (
    <>
      {query.isError && !query.data ? (
        <PanelError title="Could not load the pictures" query={query} />
      ) : pictures?.length === 0 ? (
        <EmptyState icon={Images} title="This job has no images" className="py-8" />
      ) : (
        <>
          <Preview picture={shown} size="4x" isWhole strokeWidth={2} className={cn('aspect-[3/2] w-full', shown && 'bg-gray-950')} />
          <div className="flex h-10 items-center justify-between gap-4 border-b border-rule bg-band px-4 sm:px-6">
            <span className="type-figure truncate text-gray-900" title={shown?.filename}>
              {shown?.filename}
            </span>
            {summary && <span className="type-figure shrink-0 text-gray-600">{plural(summary.detection_count + summary.segmentation_count, 'object')}</span>}
          </div>
          <div className="grid grid-cols-5 gap-2 border-b border-rule px-4 py-4 sm:px-6">
            {(pictures ?? Array.from({ length: PICTURES }, () => undefined)).map((picture, place) => (
              <button
                key={picture?.id ?? place}
                type="button"
                aria-label={picture ? `Show ${picture.filename}` : 'Loading'}
                aria-pressed={place === index}
                disabled={!picture}
                onClick={() => setIndex(place)}
                className={cn('outline-offset-2', picture && place === index && 'outline-2 outline-brand-500')}
              >
                <Preview picture={picture} size="1x" strokeWidth={1.25} className="aspect-[1.3]" />
              </button>
            ))}
          </div>
        </>
      )}
      {isReturned(job) && (
        <div className="border-b border-rule px-4 py-3 sm:px-6">
          <p className="type-name text-gray-900">Why it came back</p>
          <p className="mt-1 border-l-2 border-red-600 pl-3 text-sm text-gray-900 [overflow-wrap:anywhere]">{job.rejection_reason}</p>
        </div>
      )}
      <div className="flex items-center gap-3 border-b border-rule px-4 py-3 sm:px-6">
        {person && <Avatar name={person.name} className="size-7" />}
        <div className="min-w-0 flex-1">
          <p className="type-name truncate text-gray-900">{person?.name ?? 'Nobody has this job yet'}</p>
          <p className="truncate text-xs text-gray-600">
            {job.worked_at && job.worked_by ? `Worked on it ${formatRelativeTime(job.worked_at)}` : person ? 'It is assigned to them' : `Changed ${formatRelativeTime(job.updated_at)}`}
          </p>
        </div>
        <StatusDot status={isReturned(job) ? 'rejected' : job.status} />
      </div>
      <div className="px-4 py-4 sm:px-6">
        <ProgressLine done={job.annotated_images} total={job.total_images} text={`${job.annotated_images.toLocaleString()} of ${plural(job.total_images, 'image')} annotated`} />
      </div>
    </>
  );
}

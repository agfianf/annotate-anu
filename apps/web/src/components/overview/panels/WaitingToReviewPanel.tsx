/** How long completed jobs have waited for a decision, and the way to the one that waited longest. */

import { PanelError } from '@/components/home/parts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { buttonVariants } from '@/components/ui/button-variants';
import { overviewJobsQuery } from '@/lib/overview-client';
import { jobsToReview, jobTitle, waitFinding, waitSteps } from '@/lib/overview-work';
import { cn } from '@/lib/utils';
import type { PanelProps } from '../panel';
import { JobField, JobSquares } from './JobSquares';
import { Found } from './WorkParts';
import { PADDED } from './work-parts';

export function WaitingToReviewPanel({ project }: PanelProps) {
  const query = useQuery(overviewJobsQuery(project.id));
  if (!query.data && query.error) return <PanelError title="Could not load the jobs" query={query} />;
  if (!query.data) {
    return (
      <div role="status" aria-label="Loading" className={PADDED}>
        <div className="skeleton h-[26px] w-72 max-w-full" />
        <div className="skeleton mt-4 h-[108px]" />
        <div className="skeleton mt-4 h-14" />
      </div>
    );
  }
  const jobs = jobsToReview(query.data.tasks, new Date(query.dataUpdatedAt));
  if (jobs.length === 0) return <Found className={PADDED} detail="A job comes here when everything in it is annotated and it is sent.">{waitFinding(jobs)}</Found>;
  const steps = waitSteps(jobs);
  const oldest = jobs[0];
  const hasCounts = steps.filter((step) => step.jobs.length > 0).length > 1;
  return (
    <div className={cn('@container', PADDED)}>
      <Found>{waitFinding(jobs)}</Found>
      <JobField jobs={steps.flatMap((step) => step.jobs)} className="mt-3">
        <dl>
          {steps.map((step) => (
            <div key={step.name} className="grid min-h-9 grid-cols-[92px_minmax(0,1fr)] items-center gap-x-4 py-1.5 @min-[640px]:grid-cols-[140px_minmax(0,1fr)]">
              <dt className={cn('text-sm', step.jobs.length > 0 ? 'text-gray-900' : 'text-gray-600')}>{step.name}</dt>
              <dd className="flex min-w-0 items-center gap-3">
                {step.jobs.length > 0 ? <JobSquares jobs={step.jobs} label={step.name} /> : <span className="text-sm text-gray-600">None</span>}
                {hasCounts && step.jobs.length > 0 && <span className="type-figure text-gray-900">{step.jobs.length.toLocaleString()}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </JobField>
      <div className="mt-3 flex items-center gap-4 border-t border-rule pt-3">
        <div className="min-w-0 flex-1">
          <p title={jobTitle(oldest.job.id, oldest.task.name)} className="type-name truncate text-gray-900">
            {jobTitle(oldest.job.id, oldest.task.name)}
          </p>
          <p className="truncate text-xs text-gray-600">{[jobs.length > 1 && 'The oldest', oldest.job.assignee && `by ${oldest.job.assignee.name}`].filter(Boolean).join(', ') || 'Nobody has it'}</p>
        </div>
        <Link to="/annotation" search={{ jobId: String(oldest.job.id) }} aria-label={`Review job ${oldest.job.id}`} className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'min-w-22')}>
          Review
        </Link>
      </div>
    </div>
  );
}

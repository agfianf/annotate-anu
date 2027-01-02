/** Each task with its jobs as squares, and how many of its images are annotated. */

import { PanelError } from '@/components/home/parts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { overviewJobsQuery, type OverviewTask } from '@/lib/overview-client';
import { jobsFinding, jobsOf, marksIn, unfinishedFirst } from '@/lib/overview-work';
import { cn } from '@/lib/utils';
import type { PanelProps } from '../panel';
import { JobField, JobSquares, MarkLegend } from './JobSquares';
import { Found, MoreButton, StripLink } from './WorkParts';
import { PADDED, useSome } from './work-parts';

const TASKS = 8;
/** More squares than this get the whole width, below the name of their task. */
const IN_A_COLUMN = 30;

const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-2.5 @min-[640px]:min-h-11 @min-[640px]:grid-cols-[minmax(0,9fr)_196px_minmax(0,14fr)_auto] @min-[640px]:gap-x-5 @min-[640px]:py-2 @min-[1100px]:grid-cols-[minmax(0,1fr)_296px_minmax(0,2fr)_auto]';

export const JobsMapEnd = ({ project }: PanelProps) => (
  <StripLink to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'tasks' }}>
    All tasks
  </StripLink>
);

function TaskRow({ task, projectId }: { task: OverviewTask; projectId: number }) {
  const { id, name, annotated_images: done, total_images: total } = task;
  const isMany = task.jobs.length > IN_A_COLUMN;
  return (
    <li className={COLUMNS}>
      <Link to="/dashboard/projects/$projectId/tasks/$taskId" params={{ projectId: String(projectId), taskId: String(id) }} title={name} className={cn('type-name col-start-1 row-start-1 truncate text-gray-900 hover:underline', isMany && '@min-[640px]:col-span-2')}>
        {name}
      </Link>
      <span className="type-figure col-start-2 row-start-1 text-right text-gray-900 @min-[640px]:col-start-4 @min-[640px]:row-start-1 @min-[640px]:min-w-22">
        {done.toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()}</span>
      </span>
      {task.jobs.length > 0 ? (
        <JobSquares jobs={jobsOf([task])} label={`Jobs of ${name}`} className={cn('col-span-2', isMany ? '@min-[640px]:col-span-4 @min-[640px]:row-start-2' : '@min-[640px]:col-span-1 @min-[640px]:col-start-2 @min-[640px]:row-start-1')} />
      ) : (
        <span className="col-span-2 text-xs text-gray-600 @min-[640px]:col-span-1 @min-[640px]:col-start-2 @min-[640px]:row-start-1">No jobs yet</span>
      )}
      <ProgressBar done={done} total={total} className="col-span-2 my-[3px] @min-[640px]:col-span-1 @min-[640px]:col-start-3 @min-[640px]:row-start-1" />
    </li>
  );
}

export function JobsMapPanel({ project }: PanelProps) {
  const query = useQuery(overviewJobsQuery(project.id));
  const tasks = query.data?.tasks;
  const { some, more } = useSome(tasks && tasks.length > TASKS ? unfinishedFirst(tasks) : (tasks ?? []), TASKS);
  if (!tasks && query.error) return <PanelError title="Could not load the jobs" query={query} />;
  if (!tasks) {
    return (
      <div role="status" aria-label="Loading" className={cn('@container', PADDED)}>
        <div className="skeleton mb-3 h-[26px] w-96 max-w-full" />
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="flex h-22 items-center gap-5 @min-[640px]:h-11">
            <div className="skeleton h-4 w-28" />
            <div className="skeleton h-4 flex-1" />
          </div>
        ))}
        <div className="skeleton mt-4 h-4 w-80 max-w-full" />
      </div>
    );
  }
  const jobs = jobsOf(some);
  return (
    <div className={cn('@container', PADDED)}>
      <Found detail={jobs.length === 0 && 'A task is split into jobs when it is created.'}>{jobsFinding(tasks)}</Found>
      {tasks.length > 0 && (
        <>
          <JobField jobs={jobs} className="mt-3">
            <ul>
              {some.map((task) => (
                <TaskRow key={task.id} task={task} projectId={project.id} />
              ))}
            </ul>
          </JobField>
          <MoreButton {...more} noun="task" className="mt-2" />
          <MarkLegend marks={marksIn(jobs.map(({ job }) => job))} className="mt-4" />
        </>
      )}
    </div>
  );
}

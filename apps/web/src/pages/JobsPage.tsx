/** The jobs of one task: find your next one, hand work out, and accept or return what is finished. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { findJobs, JOB_ORDERS, ofAssignee, sortJobs, type JobOrder } from '@/components/jobs/job-list';
import { JobList } from '@/components/jobs/JobList';
import { ReturnJobDialog } from '@/components/ReturnJobDialog';
import { TableSkeleton } from '@/components/table/DataTable';
import { NOBODY, personName } from '@/components/tasks/task-list';
import Toggle from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { BackLink } from '@/components/ui/BackLink';
import { Choice } from '@/components/ui/Choice';
import { FilterMenu } from '@/components/ui/FilterMenu';
import { ArrowRight, Briefcase, Search } from '@/components/ui/icons';
import { PageBody, PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { JOB_STATUSES, statusLabel } from '@/lib/status';
import { useAuth } from '@/contexts/AuthContext';
import { useJobChange } from '@/hooks/useJobChange';
import { useWarmUp, WARM_ROWS } from '@/hooks/useWarmUp';
import { jobsApi, type Job } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { nextStep, openJobs } from '@/lib/my-work';
import { invalidateWork, jobsQuery, projectQuery, taskQuery } from '@/lib/queries';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';

type Pending = { action: 'archive' | 'delete' | 'complete'; job: Job };

export default function JobsPage() {
  const params = useParams({ strict: false }) as { taskId: string; projectId?: string };
  const { taskId } = params;
  const search = useSearch({ strict: false }) as { status?: string; assignee?: string };
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [searchText, setSearchText] = useState('');
  const deferredSearch = useDeferredValue(searchText);
  const searchInput = useRef<HTMLInputElement>(null);
  const [order, setOrder] = useState<JobOrder>('first');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (searchInput.current) {
        event.preventDefault();
        searchInput.current.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [pending, setPending] = useState<Pending | null>(null);
  const [returning, setReturning] = useState<Job | null>(null);

  const task = useQuery(taskQuery(taskId));
  const jobList = useQuery({ ...jobsQuery(taskId, includeArchived), placeholderData: keepPreviousData });
  const projectId = params.projectId ?? (task.data ? String(task.data.project_id) : '');
  const project = useQuery({ ...projectQuery(projectId), enabled: !!projectId });
  const { change, accept, returnJob } = useJobChange(taskId, projectId);

  const role = project.data?.user_role;
  const canManage = role === 'owner' || role === 'maintainer';
  const isAdmin = user?.role === 'admin';
  const jobs = jobList.data;
  const statuses = search.status?.split(',').filter(Boolean) ?? [];
  const isFiltered = statuses.length > 0 || !!search.assignee || !!searchText.trim();

  const theirs = jobs && ofAssignee(jobs, search.assignee);
  const shown = theirs && sortJobs(findJobs(theirs, deferredSearch).filter((job) => statuses.length === 0 || statuses.includes(job.status)), order);
  const presentStatuses = JOB_STATUSES.filter((status) => statuses.includes(status) || theirs?.some((job) => job.status === status));
  const people = new Map((jobs ?? []).flatMap((job) => (job.assignee_id ? [[job.assignee_id, personName(job.assignee) || 'Somebody']] : [])));
  // The address can name somebody who has no job here
  if (search.assignee && search.assignee !== NOBODY && !people.has(search.assignee)) people.set(search.assignee, search.assignee === user?.id ? personName(user) : 'Somebody without a job here');
  const open = jobs && openJobs(jobs.filter((job) => !job.is_archived));
  // One's own work comes first; without any, a job nobody has yet.
  const next =
    open?.find((job) => job.assignee_id === user?.id) ??
    (role && role !== 'viewer' ? open?.find((job) => !job.assignee_id) : undefined);

  useWarmUp([...(next ? [next] : []), ...(shown ?? []).slice(0, WARM_ROWS)].map(({ id }) => ({ to: '/annotation', search: { jobId: String(id) } })));

  const setFilter = (change: { status?: string; assignee?: string }) =>
    navigate({ to: '.', search: { ...search, ...change } as never, replace: true });

  const toggleStatus = (status: string) => {
    const kept = statuses.includes(status) ? statuses.filter((other) => other !== status) : [...statuses, status];
    void setFilter({ status: kept.join(',') || undefined });
  };

  const clearFilters = () => {
    setSearchText('');
    void setFilter({ status: undefined, assignee: undefined });
  };

  const openJob = (jobId: string) => navigate({ to: '/annotation', search: { jobId } });

  const startNext = (job: Job) => {
    // Taken first, so that nobody else starts the same job. Not worth waiting for, or stopping at.
    if (!job.assignee_id && canManage && user) {
      jobsApi
        .assign(job.id, user.id)
        .then(() => invalidateWork(queryClient, projectId))
        .catch(() => undefined);
    }
    void openJob(String(job.id));
  };

  const complete = (job: Job) =>
    change(job, () => jobsApi.complete(job.id), `Job #${job.id} is done and waits for review`, 'The job could not be marked as done');

  const remove = async (job: Job) => {
    try {
      await jobsApi.delete(job.id);
      toast.success(`Job #${job.id} deleted`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The job could not be deleted'));
    }
    invalidateWork(queryClient, projectId);
  };

  const failure = (!jobs && jobList.error) || (!task.data && task.error);
  if (failure) {
    const status = (failure as { response?: { status?: number } }).response?.status;
    const back = projectId && (
      <Button
        variant="outline"
        onClick={() => navigate({ to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'tasks' } })}
      >
        Back to the project
      </Button>
    );
    return (
      <PageBody className="py-0">
        {status === 404 || status === 422 ? (
          <EmptyState icon={Briefcase} title="This task does not exist" action={back}>
            It may have been deleted, or the address has a typing mistake.
          </EmptyState>
        ) : (
          <ErrorState
            title="Could not load the jobs"
            error={failure}
            onRetry={() => {
              void task.refetch();
              void jobList.refetch();
            }}
            isRetrying={task.isFetching || jobList.isFetching}
            action={back}
          />
        )}
      </PageBody>
    );
  }

  const unfinished = pending ? pending.job.total_images - pending.job.annotated_images : 0;

  return (
    <div>
      <PageHeader
        back={
          <BackLink
            to="/dashboard/projects/$projectId"
            params={{ projectId: projectId || '0' }}
            search={{ tab: 'tasks' }}
            label={project.data ? `Back to ${project.data.name}` : 'Back to the project'}
          />
        }
        small={task.data ? [project.data?.name, `Task #${task.data.id}`].filter(Boolean).join(', ') : <span className="skeleton block h-3 w-24" />}
        title={task.data ? task.data.name : <span className="skeleton mt-1 block h-4 w-48" />}
        description={task.data?.description}
      >
        {next && (
          <Button size="sm" onClick={() => startNext(next)}>
            {nextStep(next)} job #{next.id}
            <ArrowRight />
          </Button>
        )}
      </PageHeader>
      <PageBody>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-36 flex-1 max-sm:basis-full sm:max-w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gray-500" />
          <input ref={searchInput} type="search" aria-label="Find a job" placeholder="Find a job or a person (/)" value={searchText} onChange={(event) => setSearchText(event.target.value)} className="field h-9 !py-0 !pl-9 text-sm" />
        </label>
        <FilterMenu
          count={statuses.length + Number(!!search.assignee) + Number(includeArchived)}
          onClear={() => {
            void setFilter({ status: undefined, assignee: undefined });
            setIncludeArchived(false);
          }}
        >
          {presentStatuses.length > 0 && (
            <div role="group" aria-labelledby="job-status">
              <p id="job-status" className="mb-1.5 text-[13px] text-gray-600">Status</p>
              <div className="flex flex-wrap gap-1.5">
                {presentStatuses.map((status) => (
                  <button
                    key={status}
                    type="button"
                    aria-pressed={statuses.includes(status)}
                    onClick={() => toggleStatus(status)}
                    className={cn(
                      'h-8 rounded-full border px-3 text-[13px] transition-colors',
                      statuses.includes(status) ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-gray-300 text-gray-700 hover:border-brand-400 hover:text-gray-900'
                    )}
                  >
                    {statusLabel(status)} <span className="tabular-nums opacity-75">{theirs?.filter((job) => job.status === status).length}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <Choice isField label="Assigned to" value={search.assignee ?? ''} onChange={(assignee) => void setFilter({ assignee: assignee || undefined })}>
            <option value="">Anyone</option>
            <option value={NOBODY}>Nobody yet</option>
            {[...people].sort(([a, one], [b, other]) => Number(b === user?.id) - Number(a === user?.id) || one.localeCompare(other)).map(([id, name]) => (
              <option key={id} value={id}>{name}{id === user?.id && ' (you)'}</option>
            ))}
          </Choice>
          <Toggle checked={includeArchived} onChange={setIncludeArchived} label="Show archived" size="sm" />
        </FilterMenu>
        <span className="sr-only" aria-live="polite">{isFiltered && shown && jobs && `${shown.length} of ${plural(jobs.length, 'job')}`}</span>
        <div className="ml-auto">
          <Choice label="Sort by" value={order} onChange={(value) => setOrder(value as JobOrder)}>
            {JOB_ORDERS.map(({ value, name }) => (
              <option key={value} value={value}>{name}</option>
            ))}
          </Choice>
        </div>
      </div>

      <div className="surface overflow-hidden">
        {!shown ? (
          <TableSkeleton rows={8} />
        ) : jobs?.length === 0 ? (
          <EmptyState icon={Briefcase} title="This task has no jobs">
            Jobs are made from the images of a task when it is created. Create a new task with images to get some.
          </EmptyState>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={Briefcase}
            title="No job matches these filters"
            action={
              <Button variant="outline" onClick={clearFilters}>
                Clear the filters
              </Button>
            }
          />
        ) : (
          <JobList
            jobs={shown}
            projectId={projectId}
            userId={user?.id}
            canManage={canManage}
            onAssigneeChange={(job, assigneeId) =>
              void change(
                job,
                () => (assigneeId ? jobsApi.assign(job.id, assigneeId) : jobsApi.unassign(job.id)),
                assigneeId ? 'Job assigned' : 'Job unassigned',
                'The assignee could not be changed'
              )
            }
            onComplete={(job) =>
              job.annotated_images < job.total_images ? setPending({ action: 'complete', job }) : void complete(job)
            }
            onAccept={(job) => void accept(job)}
            onReturn={setReturning}
            onReopen={(job) =>
              void change(job, () => jobsApi.reopen(job.id), `Job #${job.id} is open again`, 'The job could not be reopened')
            }
            onArchiveToggle={
              isAdmin
                ? (job) =>
                    job.is_archived
                      ? void change(job, () => jobsApi.unarchive(job.id), 'Job restored', 'The job could not be restored')
                      : setPending({ action: 'archive', job })
                : undefined
            }
            onDelete={isAdmin ? (job) => setPending({ action: 'delete', job }) : undefined}
          />
        )}
      </div>

      <ReturnJobDialog job={returning} onClose={() => setReturning(null)} onReturn={returnJob} />
      <ConfirmationModal
        isOpen={pending !== null}
        onClose={() => setPending(null)}
        isDangerous={pending?.action === 'delete'}
        title={
          pending?.action === 'complete'
            ? `Mark job #${pending.job.id} as done?`
            : pending?.action === 'delete'
              ? `Delete job #${pending.job.id}?`
              : `Archive job #${pending?.job.id}?`
        }
        message={
          pending?.action === 'complete'
            ? `${plural(unfinished, 'image')} of ${pending.job.total_images.toLocaleString()} ${unfinished === 1 ? 'has' : 'have'} no annotations. That is fine when there is nothing to mark on them.`
            : pending?.action === 'delete'
              ? 'The job and all its annotations are deleted for good. This cannot be undone.'
              : 'The job is hidden from the list. You can restore it at any time with “Show archived”.'
        }
        confirmText={
          pending?.action === 'complete' ? 'Mark as done' : pending?.action === 'delete' ? 'Delete job' : 'Archive job'
        }
        onConfirm={() => {
          if (!pending) return;
          if (pending.action === 'complete') return complete(pending.job);
          if (pending.action === 'delete') return remove(pending.job);
          return change(pending.job, () => jobsApi.archive(pending.job.id), 'Job archived', 'The job could not be archived');
        }}
      />
      </PageBody>
    </div>
  );
}

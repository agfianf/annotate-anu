/** The jobs of one task: find your next one, hand work out, and accept or return what is finished. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { lazy, Suspense, useDeferredValue, useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { findJobs, JOB_ORDERS, ofAssignee, sortJobs, type JobOrder } from '@/components/jobs/job-list';
import { JobList } from '@/components/jobs/JobList';
import { ReturnJobDialog } from '@/components/ReturnJobDialog';
import { TableSkeleton } from '@/components/table/DataTable';
import { NOBODY, personName } from '@/components/tasks/task-list';
import Toggle from '@/components/Toggle';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/button';
import { BackLink } from '@/components/ui/BackLink';
import { Choice } from '@/components/ui/Choice';
import { FilterMenu } from '@/components/ui/FilterMenu';
import { ArrowRight, Briefcase } from '@/components/ui/icons';
import { ProjectPath } from '@/components/projects/ProjectPath';
import { PageBody, PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { SearchField } from '@/components/ui/SearchField';
import { Toolbar } from '@/components/ui/Toolbar';
import { JOB_STATUSES, statusLabel } from '@/lib/status';
import { useAuth } from '@/contexts/AuthContext';
import { useJobChange } from '@/hooks/useJobChange';
import { useSearchKey } from '@/hooks/useSearchKey';
import { useWarmUp, WARM_ROWS } from '@/hooks/useWarmUp';
import { usePageTitle } from '@/hooks/usePageTitle';
import { jobsApi, type Job } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { nextStep, openJobs } from '@/lib/my-work';
import { invalidateWork, jobsQuery, projectQuery, taskQuery } from '@/lib/queries';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';

const SimplifyDialog = lazy(() => import('@/components/simplify/SimplifyDialog').then((module) => ({ default: module.SimplifyDialog })));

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
  const searchInput = useSearchKey();
  const [order, setOrder] = useState<JobOrder>('first');
  const [pending, setPending] = useState<Pending | null>(null);
  const [returning, setReturning] = useState<Job | null>(null);
  const [simplifying, setSimplifying] = useState<Job | null>(null);

  const task = useQuery(taskQuery(taskId));
  const jobList = useQuery({ ...jobsQuery(taskId, includeArchived), placeholderData: keepPreviousData });
  const projectId = params.projectId ?? (task.data ? String(task.data.project_id) : '');
  const project = useQuery({ ...projectQuery(projectId), enabled: !!projectId });
  usePageTitle('Jobs', task.data?.name);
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
        path={<ProjectPath project={project.data} section={{ tab: 'tasks', name: 'Tasks' }} />}
        title={task.data ? task.data.name : <span className="skeleton mt-1 block h-4 w-48" />}
      >
        {next && (
          <Button size="sm" onClick={() => startNext(next)}>
            {nextStep(next)} job #{next.id}
            <ArrowRight />
          </Button>
        )}
      </PageHeader>
      <div className="page-sheet lg:min-h-[calc(100dvh-69px)]">
        {task.data?.description && <p className="border-b border-rule px-4 py-3 text-sm text-gray-600 sm:px-6">{task.data.description}</p>}
        <Toolbar>
          <SearchField
            ref={searchInput}
            label="Find a job"
            placeholder="Find a job or a person (/)"
            value={searchText}
            onChange={setSearchText}
            className="flex-1 max-sm:basis-full sm:max-w-80"
          />
          <FilterMenu
            count={statuses.length + Number(!!search.assignee) + Number(includeArchived)}
            onClear={() => {
              void setFilter({ status: undefined, assignee: undefined });
              setIncludeArchived(false);
            }}
          >
            {presentStatuses.length > 0 && (
              <div role="group" aria-labelledby="job-status">
                <p id="job-status" className="mb-1.5 text-sm font-medium text-gray-800">Status</p>
                <div className="flex flex-wrap gap-1.5">
                  {presentStatuses.map((status) => (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={statuses.includes(status)}
                      onClick={() => toggleStatus(status)}
                      className={cn(
                        'h-9 rounded-xs border px-3 text-sm transition-colors',
                        statuses.includes(status) ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-(--control-line) text-gray-900 hover:border-brand-300'
                      )}
                    >
                      {statusLabel(status)} <span className="type-figure ml-1">{theirs?.filter((job) => job.status === status).length}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Choice
              isField
              label="Assigned to"
              search="Find a person"
              value={search.assignee ?? ''}
              onChange={(assignee) => void setFilter({ assignee: assignee || undefined })}
              options={[
                { value: '', name: 'Anyone' },
                { value: NOBODY, name: 'Nobody yet' },
                ...[...people]
                  .sort(([a, one], [b, other]) => Number(b === user?.id) - Number(a === user?.id) || one.localeCompare(other))
                  .map(([id, name]) => ({ value: id, name: id === user?.id ? `${name} (you)` : name, mark: <Avatar name={name} /> })),
              ]}
            />
            <Toggle checked={includeArchived} onChange={setIncludeArchived} label="Show archived" size="sm" />
          </FilterMenu>
          <span className="sr-only" aria-live="polite">{isFiltered && shown && jobs && `${shown.length} of ${plural(jobs.length, 'job')}`}</span>
          <div className="ml-auto">
            <Choice label="Sort by" value={order} onChange={(value) => setOrder(value as JobOrder)} options={JOB_ORDERS} />
          </div>
        </Toolbar>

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
            onSimplify={role && role !== 'viewer' ? setSimplifying : undefined}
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

      {simplifying && (
        <Suspense fallback={null}>
          <SimplifyDialog
            places={[{ name: `job #${simplifying.id}`, scope: { job_ids: [Number(simplifying.id)] } }]}
            projectId={projectId}
            onClose={() => setSimplifying(null)}
          />
        </Suspense>
      )}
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
    </div>
  );
}

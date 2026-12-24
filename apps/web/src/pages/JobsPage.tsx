/** The jobs of one task: find your next one, hand work out, and accept or return what is finished. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import toast from 'react-hot-toast';
import AssigneeDropdown from '@/components/AssigneeDropdown';
import ConfirmationModal from '@/components/ConfirmationModal';
import { ReturnJobDialog } from '@/components/ReturnJobDialog';
import { TableSkeleton } from '@/components/table/DataTable';
import JobTable from '@/components/table/JobTable';
import Toggle from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { ArrowLeft, ArrowRight, Briefcase } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { JOB_STATUSES, statusLabel } from '@/lib/status';
import { useAuth } from '@/contexts/AuthContext';
import { useJobChange } from '@/hooks/useJobChange';
import { jobsApi, type Job } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { invalidateWork, jobsQuery, projectQuery, taskQuery } from '@/lib/queries';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';

type Pending = { action: 'archive' | 'delete' | 'complete'; job: Job };

/** Returned work first, then what was begun, then what was handed out. */
const NEXT_ORDER = ['rejected', 'in_progress', 'assigned', 'pending'];

export default function JobsPage() {
  const params = useParams({ strict: false }) as { taskId: string; projectId?: string };
  const { taskId } = params;
  const search = useSearch({ strict: false }) as { status?: string; assignee?: string };
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [includeArchived, setIncludeArchived] = useState(false);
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
  const isFiltered = statuses.length > 0 || !!search.assignee;

  const ofAssignee = jobs?.filter((job) => !search.assignee || job.assignee_id === search.assignee);
  const shown = ofAssignee?.filter((job) => statuses.length === 0 || statuses.includes(job.status));
  const presentStatuses = JOB_STATUSES.filter(
    (status) => statuses.includes(status) || ofAssignee?.some((job) => job.status === status)
  );
  const open = jobs
    ?.filter((job) => !job.is_archived && NEXT_ORDER.includes(job.status))
    .sort((a, b) => NEXT_ORDER.indexOf(a.status) - NEXT_ORDER.indexOf(b.status));
  // One's own work comes first; without any, a job nobody has yet.
  const next =
    open?.find((job) => job.assignee_id === user?.id) ??
    (role && role !== 'viewer' ? open?.find((job) => !job.assignee_id) : undefined);

  const setFilter = (change: { status?: string; assignee?: string }) =>
    navigate({ to: '.', search: { ...search, ...change } as never, replace: true });

  const toggleStatus = (status: string) => {
    const kept = statuses.includes(status) ? statuses.filter((other) => other !== status) : [...statuses, status];
    void setFilter({ status: kept.join(',') || undefined });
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
      <div className="surface">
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
      </div>
    );
  }

  const unfinished = pending ? pending.job.total_images - pending.job.annotated_images : 0;

  return (
    <div>
      <PageHeader
        back={
          <Link
            to="/dashboard/projects/$projectId"
            params={{ projectId: projectId || '0' }}
            search={{ tab: 'tasks' }}
            aria-label={project.data ? `Back to ${project.data.name}` : 'Back to the project'}
            title={project.data ? `Back to ${project.data.name}` : 'Back to the project'}
            className="mt-0.5 rounded-lg p-1.5 text-gray-600 transition-colors hover:bg-gray-900/5 hover:text-gray-900"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
        }
        title={
          task.data ? (
            <>
              {task.data.name} <span className="text-base font-normal text-gray-500">#{task.data.id}</span>
            </>
          ) : (
            <span className="skeleton block h-8 w-48" />
          )
        }
        description={
          task.data ? (
            [task.data.description, project.data && `In ${project.data.name}`].filter(Boolean).join('. ')
          ) : (
            <span className="skeleton mt-1 block h-4 w-32" />
          )
        }
      >
        {next && (
          <Button onClick={() => startNext(next)}>
            {next.status === 'in_progress' ? 'Continue' : 'Start'} job #{next.id}
            <ArrowRight />
          </Button>
        )}
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        {presentStatuses.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
            {presentStatuses.map((status) => (
              <button
                key={status}
                type="button"
                aria-pressed={statuses.includes(status)}
                onClick={() => toggleStatus(status)}
                className={cn(
                  'h-8 rounded-full border px-3 text-sm font-medium transition-colors',
                  statuses.includes(status)
                    ? 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'border-gray-300 bg-white text-gray-700 hover:border-emerald-400 hover:text-gray-900'
                )}
              >
                {statusLabel(status)}{' '}
                <span className="tabular-nums opacity-80">
                  {ofAssignee?.filter((job) => job.status === status).length}
                </span>
              </button>
            ))}
          </div>
        )}
        {projectId && (
          <AssigneeDropdown
            projectId={projectId}
            value={search.assignee ?? null}
            assignedUser={
              jobs?.find((job) => job.assignee_id === search.assignee)?.assignee ??
              (search.assignee === user?.id ? user : undefined)
            }
            onChange={(assignee) => void setFilter({ assignee: assignee ?? undefined })}
            placeholder="Anyone"
            noneLabel="Anyone"
            label="Filter by assignee"
            size="sm"
          />
        )}
        {jobs?.some((job) => job.assignee_id === user?.id) && search.assignee !== user?.id && (
          <Button variant="ghost" size="sm" onClick={() => void setFilter({ assignee: user?.id })}>
            Only mine
          </Button>
        )}
        {isFiltered && (
          <Button variant="ghost" size="sm" onClick={() => void setFilter({ status: undefined, assignee: undefined })}>
            Clear filters
          </Button>
        )}
        <div className="ml-auto flex items-center gap-4">
          <Toggle checked={includeArchived} onChange={setIncludeArchived} label="Show archived" size="sm" />
          {shown && jobs && (
            <span className="text-sm tabular-nums text-gray-600" aria-live="polite">
              {isFiltered ? `${shown.length} of ${plural(jobs.length, 'job')}` : plural(jobs.length, 'job')}
            </span>
          )}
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
              <Button variant="outline" onClick={() => void setFilter({ status: undefined, assignee: undefined })}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <JobTable
            jobs={shown}
            projectId={projectId}
            userId={user?.id}
            canManage={canManage}
            onJobClick={openJob}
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
    </div>
  );
}

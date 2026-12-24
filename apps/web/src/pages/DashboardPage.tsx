/** Overview: what to work on next, how far the projects are, and the newest projects. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import { Button } from '@/components/ui/button';
import { ArrowRight, Boxes, CheckCircle2, ClipboardList, Image, Plus } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { StatCard } from '@/components/ui/StatCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuth } from '@/contexts/AuthContext';
import { percent, plural } from '@/lib/format';
import { myWorkQuery, type WorkItem } from '@/lib/my-work';
import { projectsQuery } from '@/lib/queries';
import { isFinished } from '@/lib/status';
import { cn } from '@/lib/utils';

function WorkRow({ item, action }: { item: WorkItem; action: 'annotate' | 'review' }) {
  const { job, task, project } = item;
  const isReturned = !!job.rejection_reason;
  const content = (
    <>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-gray-900">
          Job #{job.id}
          <StatusBadge status={isReturned && action === 'annotate' ? 'rejected' : job.status} />
        </p>
        <p className="truncate text-sm text-gray-600">
          {task.name} in {project.name}
        </p>
        {isReturned && action === 'annotate' && (
          <p className="mt-0.5 line-clamp-2 text-sm text-red-700">Reviewer: {job.rejection_reason}</p>
        )}
      </div>
      <div className="w-24 shrink-0 text-right sm:w-36">
        <p className={cn('tabular-nums text-gray-700', isFinished(job.status) ? 'text-xs' : 'text-sm')}>
          {job.annotated_images.toLocaleString()} of {job.total_images.toLocaleString()}
          {isFinished(job.status) && ' with annotations'}
        </p>
        {!isFinished(job.status) && (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
            <div
              className="h-full rounded-full bg-emerald-500"
              style={{ width: `${percent(job.annotated_images, job.total_images)}%` }}
            />
          </div>
        )}
      </div>
      <span className="hidden w-20 shrink-0 items-center justify-end gap-1 text-sm font-medium text-emerald-600 sm:flex">
        {action === 'review' ? 'Review' : job.status === 'in_progress' ? 'Continue' : 'Start'}
        <ArrowRight className="h-4 w-4" />
      </span>
    </>
  );
  const className =
    'flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-emerald-50/70 focus-visible:-outline-offset-2';
  return action === 'annotate' ? (
    <Link to="/annotation" search={{ jobId: String(job.id) }} className={className}>
      {content}
    </Link>
  ) : (
    <Link
      to="/dashboard/projects/$projectId/tasks/$taskId"
      params={{ projectId: String(project.id), taskId: String(task.id) }}
      search={{ status: 'completed' }}
      className={className}
    >
      {content}
    </Link>
  );
}

function RowSkeletons({ count }: { count: number }) {
  return (
    <div className="divide-y divide-gray-100" role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex h-[4.5rem] items-center gap-4 px-5">
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-32" />
            <div className="skeleton h-3 w-48 max-w-full" />
          </div>
          <div className="skeleton h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [isCreating, setIsCreating] = useState(false);
  const projects = useQuery(projectsQuery());
  const work = useQuery(myWorkQuery(queryClient, user?.id, projects.data));

  const canCreate = user?.role === 'admin' || user?.role === 'member';
  const isWorkLoading = !projects.isError && !work.data && !work.isError;
  const scanned = work.data?.scannedProjects;
  const scope = scanned && projects.data && scanned < projects.data.length ? `in your ${scanned} newest projects` : undefined;

  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome back, ${user?.full_name || user?.username}`}>
        {canCreate && (
          <Button onClick={() => setIsCreating(true)}>
            <Plus />
            New project
          </Button>
        )}
      </PageHeader>

      {projects.isError ? (
        <section className="surface">
          <ErrorState
            title="Could not load your projects"
            error={projects.error}
            onRetry={() => void projects.refetch()}
            isRetrying={projects.isFetching}
          />
        </section>
      ) : (
        <>
          <section className="surface overflow-hidden" aria-labelledby="work-heading">
            <h2 id="work-heading" className="border-b border-gray-100 px-5 py-4 text-lg font-semibold text-gray-900">
              Your next jobs
            </h2>
            {isWorkLoading ? (
              <RowSkeletons count={2} />
            ) : work.data && work.data.next.length > 0 ? (
              <div className="divide-y divide-gray-100">
                {work.data.next.map((item) => (
                  <WorkRow key={item.job.id} item={item} action="annotate" />
                ))}
              </div>
            ) : (
              <p className="flex items-center gap-2 px-5 py-6 text-sm text-gray-600">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                No open job is assigned to you{scope ? ` ${scope}` : ''}. Pick one in a project below.
              </p>
            )}
          </section>

          {work.data && work.data.toReview.length > 0 && (
            <section className="surface overflow-hidden" aria-labelledby="review-heading">
              <h2 id="review-heading" className="border-b border-gray-100 px-5 py-4 text-lg font-semibold text-gray-900">
                Waiting for your review
              </h2>
              <div className="divide-y divide-gray-100">
                {work.data.toReview.map((item) => (
                  <WorkRow key={item.job.id} item={item} action="review" />
                ))}
              </div>
            </section>
          )}

          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            <StatCard label="Projects" icon={Boxes} isLoading={projects.isPending} value={projects.data?.length} />
            <StatCard label="Open tasks" icon={ClipboardList} isLoading={isWorkLoading} value={work.data?.openTasks} hint={scope} />
            <StatCard
              label="Images annotated"
              icon={Image}
              isLoading={isWorkLoading}
              value={work.data?.totalImages === 0 ? 'None yet' : work.data ? `${percent(work.data.annotatedImages, work.data.totalImages)}%` : undefined}
              hint={
                work.data &&
                `${work.data.annotatedImages.toLocaleString()} of ${plural(work.data.totalImages, 'image')}${scope ? ` ${scope}` : ''}`
              }
            />
          </div>

          <section className="surface overflow-hidden" aria-labelledby="projects-heading">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
              <h2 id="projects-heading" className="text-lg font-semibold text-gray-900">
                Recent Projects
              </h2>
              <Link to="/dashboard/projects" className="text-sm font-medium text-emerald-600 hover:underline">
                All projects
              </Link>
            </div>
            {projects.isPending ? (
              <RowSkeletons count={5} />
            ) : projects.data.length === 0 ? (
              <EmptyState
                icon={Boxes}
                title="No projects yet"
                action={canCreate && <Button onClick={() => setIsCreating(true)}>Create your first project</Button>}
              >
                {canCreate
                  ? 'A project holds the images, the labels and the people who work on them.'
                  : 'Ask a project owner to add you to a project. It will show up here.'}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-gray-100">
                {projects.data.slice(0, 5).map((project) => (
                  <li key={project.id}>
                    <Link
                      to="/dashboard/projects/$projectId"
                      params={{ projectId: String(project.id) }}
                      className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-emerald-50/70 focus-visible:-outline-offset-2"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 font-semibold text-emerald-700">
                        {project.name.charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-gray-900">{project.name}</span>
                        {project.description && (
                          <span className="block truncate text-sm text-gray-600">{project.description}</span>
                        )}
                      </span>
                      <ArrowRight className="h-5 w-5 shrink-0 text-gray-400" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <NewProjectDialog isOpen={isCreating} onClose={() => setIsCreating(false)} />
    </div>
  );
}

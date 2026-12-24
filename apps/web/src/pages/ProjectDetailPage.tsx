/** One project: its README, tasks, configuration, export history and image explorer. */

import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { Suspense } from 'react';
import ProjectTabs, { type ProjectTabId } from '@/components/ProjectTabs';
import { TableSkeleton } from '@/components/table/DataTable';
import { Boxes, ArrowLeft } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useExploreView } from '@/contexts/ExploreViewContext';
import type { ProjectDetail } from '@/lib/api-client';
import { formatDate, plural } from '@/lib/format';
import { projectQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import {
  preloadProjectTab,
  ProjectConfigurationTab,
  ProjectExploreTab,
  ProjectHistoryTab,
  ProjectReadmeTab,
  ProjectTasksTab,
} from './projectTabs';

const backLinkClass =
  'mt-0.5 rounded-lg p-1.5 text-gray-600 transition-colors hover:bg-gray-900/5 hover:text-gray-900';

function TabFallback() {
  return (
    <div className="surface overflow-hidden">
      <TableSkeleton />
    </div>
  );
}

function Facts({ project }: { project: ProjectDetail }) {
  const projectId = String(project.id);
  const link = 'rounded font-medium text-gray-800 underline-offset-2 hover:underline';
  return (
    <p className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-gray-600">
      <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: 'tasks' }} className={link}>
        {plural(project.task_count, 'task')}
      </Link>
      <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: 'configuration' }} className={link}>
        {plural(project.labels.length, 'label')}
      </Link>
      <Link
        to="/dashboard/projects/$projectId"
        params={{ projectId }}
        search={{ tab: 'configuration' }}
        hash="members"
        className={link}
      >
        {plural(project.member_count, 'member')}
      </Link>
      <span>Created {formatDate(project.created_at)}</span>
    </p>
  );
}

export default function ProjectDetailPage() {
  const { projectId } = useParams({ strict: false }) as { projectId: string };
  const search = useSearch({ strict: false }) as { tab?: ProjectTabId };
  const { isFullView } = useExploreView();
  const { data: project, error, isFetching, refetch } = useQuery(projectQuery(projectId));

  // Until the project is known, the tasks are the best guess: most projects have no README.
  const activeTab: ProjectTabId = search.tab ?? (project?.readme?.trim() ? 'readme' : 'tasks');
  const isExplore = activeTab === 'explore';
  const showHeader = !(isExplore && isFullView);

  if (!project && error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    const backToProjects = (
      <Link
        to="/dashboard/projects"
        className="inline-flex h-10 items-center rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
      >
        Go to your projects
      </Link>
    );
    return (
      <div className="surface">
        {status === 404 || status === 422 ? (
          <EmptyState icon={Boxes} title="This project does not exist" action={backToProjects}>
            It may have been deleted, or the address has a typing mistake.
          </EmptyState>
        ) : status === 403 ? (
          <EmptyState icon={Boxes} title="You are not a member of this project" action={backToProjects}>
            Ask the project owner to add you.
          </EmptyState>
        ) : (
          <ErrorState
            title="Could not load the project"
            error={error}
            onRetry={() => void refetch()}
            isRetrying={isFetching}
            action={backToProjects}
          />
        )}
      </div>
    );
  }

  return (
    <div className={isExplore ? 'flex h-[calc(100dvh-6.5rem)] min-h-[34rem] flex-col lg:h-[calc(100dvh-4rem)]' : ''}>
      {showHeader && (
        <div className="mb-4 shrink-0 space-y-4">
          <header className="flex items-start gap-2">
            <Link to="/dashboard/projects" aria-label="All projects" title="All projects" className={backLinkClass}>
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div className="min-w-0">
              {project ? (
                <>
                  <h1 className="text-2xl font-bold tracking-tight text-gray-900 [overflow-wrap:anywhere]">
                    {project.name} <span className="text-base font-normal text-gray-500">#{project.id}</span>
                  </h1>
                  {/* The explorer needs the height more than the description does. */}
                  {project.description && !isExplore && (
                    <p className="max-w-3xl text-sm text-gray-700">{project.description}</p>
                  )}
                  <Facts project={project} />
                </>
              ) : (
                <div role="status" aria-label="Loading the project">
                  <div className="skeleton h-8 w-56" />
                  <div className="skeleton mt-1.5 h-4 w-72 max-w-full" />
                </div>
              )}
            </div>
          </header>
          <ProjectTabs projectId={projectId} activeTab={activeTab} onIntent={(tab) => void preloadProjectTab(tab)} />
        </div>
      )}
      <div className={cn(isExplore && 'min-h-0 flex-1')}>
        <Suspense fallback={isExplore ? null : <TabFallback />}>
          {isExplore ? (
            <ProjectExploreTab projectId={projectId} />
          ) : activeTab === 'history' ? (
            <ProjectHistoryTab projectId={projectId} />
          ) : !project ? (
            <TabFallback />
          ) : activeTab === 'readme' ? (
            <ProjectReadmeTab key={project.id} project={project} />
          ) : activeTab === 'configuration' ? (
            <ProjectConfigurationTab key={project.id} project={project} onUpdate={() => void refetch()} />
          ) : (
            <ProjectTasksTab key={project.id} project={project} />
          )}
        </Suspense>
      </div>
    </div>
  );
}

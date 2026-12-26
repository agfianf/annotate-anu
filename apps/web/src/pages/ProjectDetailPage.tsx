/** One project: its README, tasks, configuration, versions, image explorer and auto-label runs. */

import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { Suspense, type ReactNode } from 'react';
import ProjectTabs, { type ProjectTabId } from '@/components/ProjectTabs';
import { ConfigSkeleton } from '@/components/project-config/ConfigSkeleton';
import { TableSkeleton } from '@/components/table/DataTable';
import { Boxes, ArrowLeft } from '@/components/ui/icons';
import { PageBody, PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useExploreView } from '@/contexts/ExploreViewContext';
import type { ProjectDetail } from '@/lib/api-client';
import { formatDate, plural } from '@/lib/format';
import { projectQuery } from '@/lib/queries';
import { TasksSkeleton } from '@/components/tasks/TasksSkeleton';
import { cn } from '@/lib/utils';
import { PROJECT_ACTIONS_ID, PROJECT_PLACE_ID, PROJECT_TITLE_ID } from '@/components/projectActions';
import {
  preloadProjectTab,
  ProjectAutoLabelTab,
  ProjectConfigurationTab,
  ProjectExploreTab,
  ProjectReadmeTab,
  ProjectTasksTab,
  ProjectVersionsTab,
} from './projectTabs';

function TabFallback({ tab }: { tab: ProjectTabId }) {
  if (tab === 'tasks') return <TasksSkeleton />;
  if (tab === 'configuration') return <ConfigSkeleton />;
  return (
    <div className="surface overflow-hidden">
      <TableSkeleton />
    </div>
  );
}

function Facts({ project }: { project: ProjectDetail }) {
  const projectId = String(project.id);
  const link = 'rounded underline-offset-2 hover:text-gray-900 hover:underline';
  return (
    <p className="flex gap-x-3 whitespace-nowrap text-xs text-gray-600 max-xl:hidden" title={`Created ${formatDate(project.created_at)}`}>
      <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: 'tasks' }} className={link}>
        {plural(project.task_count, 'task')}
      </Link>
      <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: 'configuration' }} className={link}>
        {plural(project.labels.length, 'label')}
      </Link>
      <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: 'configuration', part: 'members' }} className={link}>
        {plural(project.member_count, 'member')}
      </Link>
    </p>
  );
}

export default function ProjectDetailPage() {
  const { projectId } = useParams({ strict: false }) as { projectId: string };
  const search = useSearch({ strict: false }) as { tab?: ProjectTabId; run?: string; version?: string; from?: string };
  const { isFullView } = useExploreView();
  const { data: project, error, isFetching, refetch } = useQuery(projectQuery(projectId));

  // Until the project is known, the tasks are the best guess: most projects have no README.
  const activeTab: ProjectTabId = search.tab ?? (project?.readme?.trim() ? 'readme' : 'tasks');
  const isExplore = activeTab === 'explore';
  // Others who open the address of a form get the list
  const canManage = !project || project.user_role === 'owner' || project.user_role === 'maintainer';
  /** A page below a section, with a way back to it instead of the sections. */
  const below: { tab: ProjectTabId; section: string; all: string; title: ReactNode; isWide?: boolean } | null =
    activeTab === 'auto-label' && search.run === 'new' && canManage
      ? { tab: 'auto-label', section: 'Auto-label', all: 'All runs', title: 'New run', isWide: true }
      : activeTab === 'versions' && search.version === 'new' && canManage
        ? { tab: 'versions', section: 'Versions', all: 'All versions', title: <>Create version <span id={PROJECT_TITLE_ID} /></> }
        : activeTab === 'versions' && search.version && search.from
          ? { tab: 'versions', section: 'Versions', all: 'All versions', title: 'Compare', isWide: true }
          : null;
  const showHeader = !(isExplore && isFullView);

  if (!project && error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    const backToProjects = (
      <Link
        to="/dashboard/projects"
        className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
      >
        Go to your projects
      </Link>
    );
    return (
      <PageBody>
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
      </PageBody>
    );
  }

  // Explore, the tasks, the configuration, the versions and the auto-label runs fill the window up to its edges, the other sections are pages with room around them.
  const hasOwnActions = activeTab === 'tasks' || activeTab === 'configuration' || activeTab === 'versions' || activeTab === 'auto-label';
  const isFlush = isExplore || hasOwnActions;
  // What shows images gets the whole width of the window. The bar of Explore does not, so that the sections stay in their place from one to the next.
  const isWide = isExplore || below?.isWide;

  return (
    <div className={cn(isExplore && 'flex h-[calc(100dvh-4rem)] min-h-[34rem] flex-col lg:h-dvh')}>
      {showHeader && below && (
        <PageHeader
          isWide={below.isWide}
          back={
            <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: below.tab }} aria-label={below.all} title={below.all} className="-ml-1 rounded-lg p-1.5 text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900">
              <ArrowLeft className="size-[18px]" />
            </Link>
          }
          small={project ? `${project.name}, ${below.section}` : <span className="skeleton block h-3 w-24" />}
          title={below.title}
          tabs={below.title === 'Compare' && <div id={PROJECT_PLACE_ID} />}
        >
          <div id={PROJECT_ACTIONS_ID} className="flex items-center gap-2 empty:hidden" />
        </PageHeader>
      )}
      {showHeader && !below && (
        <PageHeader
          back={
            <Link to="/dashboard/projects" aria-label="All projects" title="All projects" className="-ml-1 rounded-lg p-1.5 text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900">
              <ArrowLeft className="size-[18px]" />
            </Link>
          }
          small={project ? `Project #${project.id}` : <span className="skeleton block h-3 w-16" />}
          title={project ? project.name : <span role="status" aria-label="Loading the project" className="skeleton mt-1 block h-4 w-40" />}
          tabs={<ProjectTabs projectId={projectId} activeTab={activeTab} onIntent={(tab) => void preloadProjectTab(tab)} />}
        >
          {/* The tasks, the labels, the members, the versions and the runs have their own action in this place. */}
          <div id={PROJECT_ACTIONS_ID} className="flex items-center gap-2 empty:hidden" />
          {project && !hasOwnActions && <Facts project={project} />}
        </PageHeader>
      )}
      <div className={cn(isExplore ? 'min-h-0 flex-1 p-2' : !isFlush && 'p-4 sm:p-6', !isWide && (isFlush ? 'page-sheet' : 'page-frame'))}>
        {project?.description && activeTab === 'readme' && <p className="mb-4 max-w-3xl text-sm text-gray-700">{project.description}</p>}
        <Suspense fallback={isExplore ? null : <TabFallback tab={activeTab} />}>
          {isExplore ? (
            <ProjectExploreTab projectId={projectId} />
          ) : !project ? (
            <TabFallback tab={activeTab} />
          ) : activeTab === 'readme' ? (
            <ProjectReadmeTab key={project.id} project={project} />
          ) : activeTab === 'configuration' ? (
            <ProjectConfigurationTab key={project.id} project={project} onUpdate={() => void refetch()} />
          ) : activeTab === 'versions' ? (
            <ProjectVersionsTab key={project.id} project={project} />
          ) : activeTab === 'auto-label' ? (
            <ProjectAutoLabelTab key={project.id} project={project} />
          ) : (
            <ProjectTasksTab key={project.id} project={project} />
          )}
        </Suspense>
      </div>
    </div>
  );
}

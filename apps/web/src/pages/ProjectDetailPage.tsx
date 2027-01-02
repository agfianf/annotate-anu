/** One project: its overview, README, tasks, configuration, versions, image explorer and auto-label runs. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { Suspense, type ReactNode } from 'react';
import ProjectTabs from '@/components/ProjectTabs';
import { OverviewSkeleton } from '@/components/overview/OverviewSkeleton';
import { ConfigSkeleton } from '@/components/project-config/ConfigSkeleton';
import { TableSkeleton } from '@/components/table/DataTable';
import { BackLink } from '@/components/ui/BackLink';
import { buttonVariants } from '@/components/ui/button-variants';
import { Boxes } from '@/components/ui/icons';
import { PageBody, PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useExploreView } from '@/contexts/ExploreViewContext';
import { useWarmExplore } from '@/hooks/useWarmUp';
import { usePageTitle } from '@/hooks/usePageTitle';
import type { ProjectDetail } from '@/lib/api-client';
import { formatDate, plural } from '@/lib/format';
import { PROJECT_TABS, type ProjectTabId } from '@/lib/project-tabs';
import { projectQuery } from '@/lib/queries';
import { TasksSkeleton } from '@/components/tasks/TasksSkeleton';
import { cn } from '@/lib/utils';
import { ProjectName, ProjectPath } from '@/components/projects/ProjectPath';
import { PROJECT_ACTIONS_ID, PROJECT_PLACE_ID, PROJECT_TITLE_ID } from '@/components/projectActions';
import {
  prefetchProjectTab,
  ProjectAutoLabelTab,
  ProjectConfigurationTab,
  ProjectExploreTab,
  ProjectOverviewTab,
  ProjectReadmeTab,
  ProjectTasksTab,
  ProjectVersionsTab,
} from './projectTabs';

function TabFallback({ tab }: { tab: ProjectTabId }) {
  if (tab === 'overview') return <OverviewSkeleton />;
  if (tab === 'tasks') return <TasksSkeleton />;
  if (tab === 'configuration') return <ConfigSkeleton />;
  return (
    <TableSkeleton />
  );
}

function Facts({ project }: { project: ProjectDetail }) {
  const projectId = String(project.id);
  const link = 'underline-offset-2 hover:text-gray-900 hover:underline';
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
  const queryClient = useQueryClient();
  const { data: project, error, isFetching, refetch } = useQuery(projectQuery(projectId));

  const activeTab: ProjectTabId = search.tab ?? 'overview';
  const isExplore = activeTab === 'explore';
  useWarmExplore(projectId, !isExplore);
  // Others who open the address of a form get the list
  const canManage = !project || project.user_role === 'owner' || project.user_role === 'maintainer';
  /** A page below a section, with a way back to it instead of the sections. */
  const below: { tab: ProjectTabId; section: string; all: string; /** For the browser tab. */ name: string; title: ReactNode; isWide?: boolean } | null =
    activeTab === 'auto-label' && search.run === 'new' && canManage
      ? { tab: 'auto-label', section: 'Auto-label', all: 'All runs', name: 'New run', title: 'New run', isWide: true }
      : activeTab === 'versions' && search.version === 'new' && canManage
        ? { tab: 'versions', section: 'Versions', all: 'All versions', name: 'Create version', title: <span className="block truncate">Create version <span id={PROJECT_TITLE_ID} /></span> }
        : activeTab === 'versions' && search.version && search.from
          ? { tab: 'versions', section: 'Versions', all: 'All versions', name: 'Compare versions', title: 'Compare', isWide: true }
          : null;
  const showHeader = !(isExplore && isFullView);
  usePageTitle(below?.name ?? PROJECT_TABS.find(({ id }) => id === activeTab)?.label, project?.name);

  if (!project && error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    const backToProjects = (
      <Link
        to="/dashboard/projects"
        className={buttonVariants()}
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

  // Explore, the overview, the tasks, the configuration, the versions and the auto-label runs fill the window up to its edges, the other sections are pages with room around them.
  const hasOwnActions = activeTab === 'overview' || activeTab === 'tasks' || activeTab === 'configuration' || activeTab === 'versions' || activeTab === 'auto-label';
  const isFlush = isExplore || hasOwnActions;
  // What shows images gets the whole width of the window. The bar of Explore does not, so that the sections stay in their place from one to the next.
  const isWide = isExplore || below?.isWide;

  return (
    <div className={cn(isExplore && 'flex h-[calc(100dvh-4rem)] min-h-[34rem] flex-col lg:h-dvh')}>
      {showHeader && below && (
        <PageHeader
          isWide={below.isWide}
          back={
            <BackLink to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: below.tab }} label={below.all} />
          }
          path={<ProjectPath project={project} section={{ tab: below.tab, name: below.section }} />}
          title={below.title}
          tabs={below.title === 'Compare' && <div id={PROJECT_PLACE_ID} />}
        >
          <div id={PROJECT_ACTIONS_ID} className="flex items-center gap-2 empty:hidden" />
        </PageHeader>
      )}
      {showHeader && !below && (
        <PageHeader
          back={
            <BackLink to="/dashboard/projects" label="All projects" />
          }
          title={project ? <ProjectName key={project.id} id={project.id} name={project.name} /> : <span role="status" aria-label="Loading the project" className="skeleton mt-1 block h-4 w-40" />}
          tabs={<ProjectTabs projectId={projectId} activeTab={activeTab} onIntent={(tab) => void prefetchProjectTab(queryClient, projectId, tab)} />}
        >
          {/* The overview, the tasks, the labels, the members, the versions and the runs have their own action in this place. */}
          <div id={PROJECT_ACTIONS_ID} className="flex items-center gap-2 empty:hidden" />
          {project && !hasOwnActions && <Facts project={project} />}
        </PageHeader>
      )}
      <div className={cn(isExplore ? 'min-h-0 flex-1' : !isFlush && 'p-4 sm:p-6', !isWide && (isFlush ? 'page-sheet' : 'page-frame'))}>
        {project?.description && activeTab === 'readme' && <p className="mb-4 max-w-3xl text-sm text-gray-700">{project.description}</p>}
        <Suspense fallback={isExplore ? null : <TabFallback tab={activeTab} />}>
          {isExplore ? (
            <ProjectExploreTab projectId={projectId} />
          ) : !project ? (
            <TabFallback tab={activeTab} />
          ) : activeTab === 'overview' ? (
            <ProjectOverviewTab key={project.id} project={project} />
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
